import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Monitor, DeviceMobile as Smartphone, Globe, SignOut as LogOut, MapPin, Clock } from "@phosphor-icons/react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/contexts/LanguageContext";
import { getAuthSessionId } from "@/utils/authSessionId";

interface Session {
  id: string;
  ip_address?: string;
  user_agent?: string;
  created_at: string;
  last_activity: string;
  is_current: boolean;
  location?: string;
}

export function SessionManager() {
  const { toast } = useToast();
  const { t, language } = useLanguage();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadSessions();
    
    const updateSessionActivity = async () => {
      const { data: user } = await supabase.auth.getUser();
      const { data: session } = await supabase.auth.getSession();
      
      const currentSessionId = await getAuthSessionId(session?.session?.access_token);
      
      if (user.user && currentSessionId) {
        await supabase
          .from('user_sessions')
          .update({ last_activity: new Date().toISOString() })
          .eq('user_id', user.user.id)
          .eq('session_id', currentSessionId);
      }
    };

    updateSessionActivity();
    
    const interval = setInterval(updateSessionActivity, 5 * 60 * 1000);
    
    const activityEvents = ['mousedown', 'mousemove', 'keypress', 'scroll', 'touchstart'];
    let lastActivity = Date.now();
    
    const throttledUpdate = () => {
      const now = Date.now();
      if (now - lastActivity > 60000) {
        lastActivity = now;
        updateSessionActivity();
      }
    };

    activityEvents.forEach(event => {
      document.addEventListener(event, throttledUpdate, true);
    });

    return () => {
      clearInterval(interval);
      activityEvents.forEach(event => {
        document.removeEventListener(event, throttledUpdate, true);
      });
    };
  }, []);

  const validateSessionExpiry = (session: any) => {
    if (!session.expires_at) return true;
    const expiryTime = new Date(session.expires_at);
    const now = new Date();
    if (expiryTime <= now) {
      return false;
    }
    return true;
  };

  const loadSessions = async () => {
    setLoading(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) return;

      const { data: session } = await supabase.auth.getSession();
      const currentSessionId = await getAuthSessionId(session?.session?.access_token);

      const { data: sessionsData, error } = await supabase
        .from('user_sessions')
        .select('*')
        .eq('user_id', user.user.id)
        .is('terminated_at', null)
        .order('last_activity', { ascending: false });

      if (error) {
        console.error('Error fetching sessions:', error);
        if (currentSessionId) {
          await createCurrentSession(user.user.id, currentSessionId);
        }
        setSessions([]);
        return;
      }

      const processedSessions = sessionsData.map(sessionRecord => {
        const isValid = validateSessionExpiry(sessionRecord);
        const isCurrent = currentSessionId !== null && sessionRecord.session_id === currentSessionId;

        return {
          id: sessionRecord.id,
          ip_address: sessionRecord.ip_address as string || undefined,
          user_agent: sessionRecord.user_agent as string || undefined,
          created_at: sessionRecord.created_at,
          last_activity: sessionRecord.last_activity,
          expires_at: sessionRecord.expires_at,
          is_current: isCurrent && isValid,
          is_expired: !isValid,
          location: sessionRecord.location as string || getLocationFromIP(sessionRecord.ip_address as string)
        };
      });

      if (!processedSessions.some(s => s.is_current) && currentSessionId) {
        await createCurrentSession(user.user.id, currentSessionId);
        await loadSessions();
        return;
      }

      setSessions(processedSessions);
    } catch (error) {
      console.error('Error loading sessions:', error);
      toast({
        title: t('common.error'),
        description: t('session.load_error'),
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const createCurrentSession = async (userId: string, sessionId: string) => {
    try {
      const userAgent = navigator.userAgent;
      
      await supabase
        .from('user_sessions')
        .update({ is_current: false })
        .eq('user_id', userId);

      await supabase
        .from('user_sessions')
        .insert({
          user_id: userId,
          session_id: sessionId,
          user_agent: userAgent,
          ip_address: await getCurrentIP(),
          location: await getCurrentLocation(),
          is_current: true,
          last_activity: new Date().toISOString(),
          expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          security_flags: {
            created_from: 'web_app',
            ip_verified: true,
            browser_validated: true
          }
        });

    } catch (error) {
      console.error('Error creating session:', error);
    }
  };

  const getCurrentIP = async (): Promise<string | null> => {
    try {
      const { data, error } = await supabase.functions.invoke('session-manager', {
        body: { action: 'get_current_ip' }
      });
      if (error) throw error;
      return data?.ip || null;
    } catch (error) {
      console.error('Error getting IP:', error);
      return null;
    }
  };

  const getCurrentLocation = async (): Promise<string | null> => {
    try {
      const { data, error } = await supabase.functions.invoke('session-manager', {
        body: { action: 'get_current_ip' }
      });
      if (error) throw error;
      return data?.location || t('session.unknown_location');
    } catch (error) {
      console.error('Error getting location:', error);
      return t('session.unknown_location');
    }
  };

  const getBrowserInfo = (userAgent: string): string => {
    if (!userAgent) return t('session.unknown_browser');
    
    if (userAgent.includes('Chrome') && !userAgent.includes('Edg')) {
      const chromeMatch = userAgent.match(/Chrome\/(\d+)/);
      const version = chromeMatch ? ` ${chromeMatch[1]}` : '';
      return `Google Chrome${version}`;
    }
    if (userAgent.includes('Edg')) {
      const edgeMatch = userAgent.match(/Edg\/(\d+)/);
      const version = edgeMatch ? ` ${edgeMatch[1]}` : '';
      return `Microsoft Edge${version}`;
    }
    if (userAgent.includes('Safari') && !userAgent.includes('Chrome')) {
      const safariMatch = userAgent.match(/Version\/(\d+)/);
      const version = safariMatch ? ` ${safariMatch[1]}` : '';
      return `Safari${version}`;
    }
    if (userAgent.includes('Firefox')) {
      const firefoxMatch = userAgent.match(/Firefox\/(\d+)/);
      const version = firefoxMatch ? ` ${firefoxMatch[1]}` : '';
      return `Firefox${version}`;
    }
    return t('session.unknown_browser');
  };

  const getOperatingSystem = (userAgent: string): string => {
    if (!userAgent) return '';
    if (userAgent.includes('Windows NT 10.0')) return 'Windows 10/11';
    if (userAgent.includes('Windows NT 6.3')) return 'Windows 8.1';
    if (userAgent.includes('Windows NT 6.2')) return 'Windows 8';
    if (userAgent.includes('Windows NT 6.1')) return 'Windows 7';
    if (userAgent.includes('Windows')) return 'Windows';
    if (userAgent.includes('Mac OS X')) {
      const macMatch = userAgent.match(/Mac OS X (\d+_\d+)/);
      return macMatch ? `macOS ${macMatch[1].replace('_', '.')}` : 'macOS';
    }
    if (userAgent.includes('Linux')) return 'Linux';
    if (userAgent.includes('Android')) {
      const androidMatch = userAgent.match(/Android (\d+)/);
      return androidMatch ? `Android ${androidMatch[1]}` : 'Android';
    }
    if (userAgent.includes('iPhone') || userAgent.includes('iPad')) {
      const iosMatch = userAgent.match(/OS (\d+_\d+)/);
      return iosMatch ? `iOS ${iosMatch[1].replace('_', '.')}` : 'iOS';
    }
    return '';
  };

  const getLocationFromIP = (_ip: string | null): string => {
    return t('session.unknown_location');
  };

  const terminateSession = async (sessionId: string) => {
    setLoading(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) return;

      const { error } = await supabase
        .from('user_sessions')
        .update({ terminated_at: new Date().toISOString(), is_current: false })
        .eq('id', sessionId)
        .eq('user_id', user.user.id);

      if (error) throw error;

      setSessions(prev => prev.filter(s => s.id !== sessionId));
      
      await supabase.from('security_audit_log').insert({
        user_id: user.user.id,
        action_type: 'session_terminated',
        resource_type: 'user_session',
        resource_id: sessionId,
        metadata: { session_id: sessionId, terminated_at: new Date().toISOString() }
      });

      toast({ title: t('session.terminated'), description: t('session.terminated_desc') });
    } catch (error: any) {
      console.error('Error terminating session:', error);
      toast({ title: t('common.error'), description: t('session.terminate_error'), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const terminateAllSessions = async () => {
    setLoading(true);
    try {
      const { data: user } = await supabase.auth.getUser();
      if (!user.user) return;

      const { data: session } = await supabase.auth.getSession();
      const currentSessionId = await getAuthSessionId(session?.session?.access_token);
      if (!currentSessionId) throw new Error('No active session');

      const otherSessions = sessions.filter(s => !s.is_current);
      
      const { error } = await supabase
        .from('user_sessions')
        .update({ terminated_at: new Date().toISOString(), is_current: false })
        .eq('user_id', user.user.id)
        .is('terminated_at', null)
        .neq('session_id', currentSessionId);

      if (error) throw error;

      // Also closes the sessions that never reached user_sessions.
      const { error: signOutError } = await supabase.auth.signOut({ scope: 'others' });
      if (signOutError) throw signOutError;
      
      await supabase.from('security_audit_log').insert({
        user_id: user.user.id,
        action_type: 'all_sessions_terminated',
        resource_type: 'user_session',
        metadata: { sessions_terminated: otherSessions.length, terminated_at: new Date().toISOString() }
      });

      setSessions(prev => prev.filter(s => s.is_current));
      
      toast({
        title: t('session.all_terminated'),
        description: t('session.n_terminated').replace('{n}', String(otherSessions.length)),
      });
    } catch (error: any) {
      console.error('Error terminating sessions:', error);
      toast({ title: t('common.error'), description: t('session.terminate_all_error'), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const getDeviceIcon = (userAgent?: string) => {
    if (!userAgent) return Globe;
    if (userAgent.includes('Mobile') || userAgent.includes('iPhone') || userAgent.includes('Android')) {
      return Smartphone;
    }
    return Monitor;
  };

  const formatLastActivity = (timestamp: string) => {
    const date = new Date(timestamp);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const minutes = Math.floor(diff / (1000 * 60));
    
    if (minutes < 1) return t('session.less_than_1_min');
    if (minutes < 60) return t('session.minutes_ago').replace('{n}', String(minutes));
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('session.hours_ago').replace('{n}', String(hours));
    const days = Math.floor(hours / 24);
    return t('session.days_ago').replace('{n}', String(days));
  };

  const getUniqueSessions = () => {
    const uniqueMap = new Map<string, Session>();
    
    sessions.forEach(session => {
      const browserName = getBrowserInfo(session.user_agent || '');
      const os = getOperatingSystem(session.user_agent || '');
      const key = `${browserName}-${os}-${session.ip_address || 'unknown'}`;
      
      if (uniqueMap.has(key)) {
        const existing = uniqueMap.get(key)!;
        if (session.is_current || new Date(session.last_activity) > new Date(existing.last_activity)) {
          uniqueMap.set(key, session);
        }
      } else {
        uniqueMap.set(key, session);
      }
    });
    
    return Array.from(uniqueMap.values());
  };

  const uniqueSessions = getUniqueSessions();

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-sm font-medium text-foreground">{t('session.active_sessions')}</h3>
        
        {uniqueSessions.filter(s => !s.is_current).length > 0 && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
                <LogOut className="h-4 w-4 mr-2" />
                {t('session.terminate_all')}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('session.terminate_all_title')}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('session.terminate_all_desc')}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t('um.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={terminateAllSessions}
                  disabled={loading}
                  className="bg-destructive hover:bg-destructive/90"
                >
                  {t('session.terminate_all')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </div>

      <div className="space-y-3">
        {uniqueSessions.map((session) => {
          const DeviceIcon = getDeviceIcon(session.user_agent);
          
          return (
            <Card key={session.id} className={session.is_current ? "ring-2 ring-primary" : ""}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-3">
                    <div className="p-2 rounded-lg bg-muted">
                      <DeviceIcon className="h-5 w-5" />
                    </div>
                    <div className="flex-1">
                      <div className="flex items-center gap-2">
                        <h4 className="font-medium">
                          {getBrowserInfo(session.user_agent || '')}
                        </h4>
                        {session.is_current && (
                          <Badge variant="secondary" className="bg-primary text-white text-xs">
                            {t('session.current')}
                          </Badge>
                        )}
                      </div>
                      
                      {getOperatingSystem(session.user_agent || '') && (
                        <p className="text-xs text-muted-foreground">
                          {getOperatingSystem(session.user_agent || '')}
                        </p>
                      )}
                      
                      <div className="flex items-center gap-4 text-sm text-muted-foreground mt-2">
                        <div className="flex items-center gap-1">
                          <Globe className="h-3 w-3" />
                          <span className="truncate max-w-[120px]" title={session.ip_address || t('session.ip_unavailable')}>
                            {session.ip_address || t('session.ip_unavailable')}
                          </span>
                        </div>
                        {session.location && session.location !== t('session.unknown_location') && (
                          <div className="flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            <span className="truncate max-w-[150px]" title={session.location}>
                              {session.location}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatLastActivity(session.last_activity)}
                        </div>
                      </div>
                      
                      <div className="text-xs text-muted-foreground mt-1">
                        {t('session.created')} {new Date(session.created_at).toLocaleDateString(language === 'es' ? 'es-ES' : 'en-US', {
                          year: 'numeric',
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit'
                        })}
                      </div>
                    </div>
                  </div>

                  {!session.is_current && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="outline" size="sm" aria-label={t('session.terminate')} title={t('session.terminate')} className="text-destructive hover:text-destructive">
                          <LogOut className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>{t('session.terminate')}</AlertDialogTitle>
                          <AlertDialogDescription>
                            {t('session.terminate_desc')}
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>{t('um.cancel')}</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => terminateSession(session.id)}
                            disabled={loading}
                            className="bg-destructive hover:bg-destructive/90"
                          >
                            {t('session.terminate')}
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {uniqueSessions.length === 0 && (
        <Card>
          <CardContent className="py-8 text-center">
            <Monitor className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
            <h3 className="text-lg font-medium mb-2">{t('session.no_active')}</h3>
            <p className="text-muted-foreground">
              {t('session.no_found')}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
