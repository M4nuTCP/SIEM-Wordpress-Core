import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  readAlertBody,
  corsHeaders,
  validateSiemWpToken,
  checkRateLimit,
  rateLimitResponse,
  createSupabaseAdmin,
  createCanonicalAlert,
  jsonResponse,
  logActivity,
  checkDeduplicated
} from "../_shared/siemwp-utils.ts";

// Scanner detection alert interface
interface ScannerDetectionAlert {
  alert_type: string;
  severity: string;
  title: string;
  message: string;
  details: {
    detected_tools: Array<{
      tool: string;
      category: string;
      severity: string;
      pattern_matched: string;
    }>;
    user_agent: string;
    ip_address: string;
    context: string;
    request_uri: string;
    request_method: string;
    referrer?: string;
    query_params?: string[];
    suspicious_indicators?: string[];
    timestamp: string;
    is_authenticated: boolean;
    current_user: string;
  };
  site_id: string;
}

// Tool categories with base severities
const TOOL_CATEGORIES = {
  "SQL Injection Scanner": { severity: "critical", tools: ["sqlmap", "jsql", "sqlninja"] },
  "Exploitation Framework": { severity: "critical", tools: ["metasploit", "msf"] },
  "Command Injection Scanner": { severity: "critical", tools: ["commix"] },
  "WordPress Scanner": { severity: "high", tools: ["wpscan", "cmsmap", "wp-scan"] },
  "Vulnerability Scanner": { severity: "high", tools: ["nikto", "acunetix", "nessus", "openvas"] },
  "Security Testing Suite": { severity: "high", tools: ["burp", "burpsuite", "owasp", "zap"] },
  "XSS Scanner": { severity: "high", tools: ["xsstrike", "xsser"] },
  "Directory Brute-forcer": { severity: "medium", tools: ["gobuster", "dirb", "ffuf", "dirbuster"] },
  "Web Fuzzer": { severity: "medium", tools: ["wfuzz", "ffuf"] },
  "WAF Detector": { severity: "medium", tools: ["wafw00f"] },
  "Port Scanner": { severity: "medium", tools: ["nmap", "masscan", "zmap"] },
  "Web Fingerprinter": { severity: "low", tools: ["whatweb", "builtwith"] },
  "Reconnaissance Tool": { severity: "low", tools: ["amass", "theharvester", "subfinder"] },
  "Command Line Tool": { severity: "low", tools: ["curl", "wget", "httpie"] }
};

// Detect tool category from user agent or tool name
function detectToolCategory(userAgent: string, toolName?: string): { category: string; severity: string } | null {
  const searchText = (toolName || userAgent).toLowerCase();
  
  for (const [category, info] of Object.entries(TOOL_CATEGORIES)) {
    for (const tool of info.tools) {
      if (searchText.includes(tool)) {
        return { category, severity: info.severity };
      }
    }
  }
  
  // Generic scanner detection patterns
  const scannerPatterns = [
    { pattern: /scanner|scan/i, category: "Vulnerability Scanner", severity: "high" },
    { pattern: /exploit/i, category: "Exploitation Framework", severity: "critical" },
    { pattern: /injection|sqli/i, category: "SQL Injection Scanner", severity: "critical" },
    { pattern: /bruteforce|brute/i, category: "Directory Brute-forcer", severity: "medium" },
    { pattern: /fuzz/i, category: "Web Fuzzer", severity: "medium" }
  ];
  
  for (const { pattern, category, severity } of scannerPatterns) {
    if (pattern.test(searchText)) {
      return { category, severity };
    }
  }
  
  return null;
}

// Calculate dynamic severity
function calculateSeverity(baseSeverity: string, context: string, suspiciousCount: number): string {
  const severityLevels = ["low", "medium", "high", "critical"];
  let currentIndex = severityLevels.indexOf(baseSeverity);
  
  // Context modifier: login attempts are more serious
  if (context === "login_attempt") {
    currentIndex = Math.min(currentIndex + 1, severityLevels.length - 1);
  }
  
  // Suspicious indicators modifier: 3+ indicators increase severity
  if (suspiciousCount >= 3) {
    currentIndex = Math.min(currentIndex + 1, severityLevels.length - 1);
  }
  
  return severityLevels[currentIndex];
}

// Generate deduplication key
function generateDedupKey(ipAddress: string, toolCategory: string, siteId: string): string {
  return `scanner_${siteId}_${ipAddress}_${toolCategory.toLowerCase().replace(/\s+/g, '_')}`;
}

serve(async (req) => {
  console.log("scanner_detected_alert_request", {
    method: req.method,
    timestamp: new Date().toISOString()
  });

  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    // Validate token and get site ID
    const validation = await validateSiemWpToken(req);
    if (!validation.valid) {
      return jsonResponse({ error: validation.error }, 401);
    }

    const siteId = validation.siteId!;
    
    // Check rate limit
    const rateLimitResult = checkRateLimit(siteId, 200, 'scanner-detected-alert');
    if (rateLimitResult.allowed !== true) {
      return rateLimitResponse(rateLimitResult);
    }

    const bodyRead = await readAlertBody(req);
    if (!bodyRead.ok) {
      return jsonResponse({ error: bodyRead.error }, bodyRead.status);
    }
    const alertData: ScannerDetectionAlert = bodyRead.body;

    // Validate required fields
    const { alert_type, severity, title, message, details } = alertData;
    if (!alert_type || !severity || !title || !message || !details) {
      return jsonResponse({ error: 'Missing required fields' }, 400);
    }

    // Validate severity
    const validSeverities = ['low', 'medium', 'high', 'critical', 'info'];
    if (!validSeverities.includes(severity)) {
      return jsonResponse({ error: 'Invalid severity' }, 400);
    }

    // Validate details structure
    if (!details.user_agent || !details.ip_address || !details.detected_tools || !Array.isArray(details.detected_tools)) {
      return jsonResponse({ error: 'Invalid details structure' }, 400);
    }

    // Process detected tools and calculate final severity
    let finalSeverity = severity;
    let mostCriticalCategory = "";
    let isCriticalTool = false;

    for (const tool of details.detected_tools) {
      const detectedCategory = detectToolCategory(details.user_agent, tool.tool);
      if (detectedCategory) {
        tool.category = detectedCategory.category;
        tool.severity = detectedCategory.severity;
        
        // Check if this is a critical exploitation tool
        if (["Exploitation Framework", "SQL Injection Scanner", "Command Injection Scanner"].includes(detectedCategory.category)) {
          isCriticalTool = true;
          mostCriticalCategory = detectedCategory.category;
        }
        
        // Update severity if this tool is more severe
        const calculatedSeverity = calculateSeverity(
          detectedCategory.severity, 
          details.context || "general_request", 
          details.suspicious_indicators?.length || 0
        );
        
        const severityLevels = ["low", "medium", "high", "critical"];
        if (severityLevels.indexOf(calculatedSeverity) > severityLevels.indexOf(finalSeverity)) {
          finalSeverity = calculatedSeverity;
        }
      }
    }

    const supabase = createSupabaseAdmin();

    // Check for deduplication
    const primaryTool = details.detected_tools[0];
    const dedupKey = generateDedupKey(details.ip_address, primaryTool.category || "Unknown", siteId);
    const isDuplicated = await checkDeduplicated(supabase, siteId, "scanner_detected", dedupKey, 300); // 5 minute cooldown

    if (isDuplicated) {
      console.log(`Scanner detection deduplicated: ${dedupKey}`);
      return jsonResponse({ 
        success: true, 
        message: "Alert deduplicated",
        deduplication_key: dedupKey 
      }, 200);
    }

    // Create canonical alert
    const canonicalResult = await createCanonicalAlert(supabase, {
      siteId: siteId,
      alertType: "scanner_detected",
      severity: finalSeverity,
      title: title,
      message: message,
      details: details
    });

    if (canonicalResult.error) {
      console.error("Error creating canonical alert:", canonicalResult.error);
      throw new Error(`Failed to create canonical alert: ${canonicalResult.error.message}`);
    }

    const canonicalAlert = canonicalResult.alert;

    // Log security event for critical detections
    if (isCriticalTool) {
      const { error: securityError } = await supabase
        .from('security_events')
        .insert({
          event_type: 'scanner_detection_critical',
          severity: 'critical',
          description: `Critical scanner tool detected: ${mostCriticalCategory}`,
          source_ip: details.ip_address,
          metadata: {
            tool_category: mostCriticalCategory,
            user_agent: details.user_agent.substring(0, 500),
            request_uri: details.request_uri,
            site_id: siteId,
            alert_id: canonicalAlert.event_uuid
          }
        });

      if (securityError) {
        console.error("Error logging security event:", securityError);
      }
    }

    // Log activity
    await logActivity(
      supabase,
      'alert_received',
      `Scanner detection alert received from site ${siteId}`,
      {
        alert_type: "scanner_detected",
        severity: finalSeverity,
        tools_detected: details.detected_tools.length,
        ip_address: details.ip_address,
        most_critical_category: mostCriticalCategory,
        is_critical_tool: isCriticalTool
      }
    );

    // Prepare response actions
    const actionsTaken = ["ip_logged", "alert_created"];
    if (isCriticalTool) {
      actionsTaken.push("security_incident_logged");
    }
    if (finalSeverity === 'critical') {
      actionsTaken.push("admin_notified");
    }

    const response = {
      success: true,
      alert_id: canonicalAlert.event_uuid,
      message: "Scanner detection alert created successfully",
      severity: finalSeverity,
      actions_taken: actionsTaken,
      is_critical_tool: isCriticalTool,
      tools_detected: details.detected_tools.length
    };

    if (isCriticalTool) {
      response.breach_indication = true;
      response.category = mostCriticalCategory;
    }

    return jsonResponse(response, 201);

  } catch (error) {
    console.error('Error processing scanner detection alert:', error);

    // The plugin keeps the alert in its own retry queue on any 5xx.
    return jsonResponse({ success: false, error: 'Internal server error' }, 500);
  }
});
