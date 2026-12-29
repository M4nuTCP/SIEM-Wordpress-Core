
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "admin_panel_mfa": {
                  Row: {
                    "created_at": string,"enrolled_at": string | null,"id": string,"last_counter": number | null,"pending_created_at": string | null,"pending_secret_enc": string | null,"secret_enc": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"enrolled_at"?: string | null,"id": string,"last_counter"?: number | null,"pending_created_at"?: string | null,"pending_secret_enc"?: string | null,"secret_enc"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"enrolled_at"?: string | null,"id"?: string,"last_counter"?: number | null,"pending_created_at"?: string | null,"pending_secret_enc"?: string | null,"secret_enc"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"alert_correlations": {
                  Row: {
                    "child_alert_id": string,"confidence_score": number | null,"correlation_type": string,"created_at": string,"id": string,"parent_alert_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "child_alert_id": string,"confidence_score"?: number | null,"correlation_type": string,"created_at"?: string,"id"?: string,"parent_alert_id": string
                  }
                  Update: {
                    "child_alert_id"?: string,"confidence_score"?: number | null,"correlation_type"?: string,"created_at"?: string,"id"?: string,"parent_alert_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fk_alert_correlations_child"
      columns: ["child_alert_id"]
isOneToOne: false
      referencedRelation: "alerts"
      referencedColumns: ["event_uuid"]
    },{
      foreignKeyName: "fk_alert_correlations_parent"
      columns: ["parent_alert_id"]
isOneToOne: false
      referencedRelation: "alerts"
      referencedColumns: ["event_uuid"]
    }
                  ]
                },"alert_dedup_cache": {
                  Row: {
                    "alert_type": string,"cache_key": string,"created_at": string,"expires_at": string,"id": string,"site_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_type": string,"cache_key": string,"created_at"?: string,"expires_at": string,"id"?: string,"site_id": string
                  }
                  Update: {
                    "alert_type"?: string,"cache_key"?: string,"created_at"?: string,"expires_at"?: string,"id"?: string,"site_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"alert_read_state": {
                  Row: {
                    "alert_event_uuid": string,"read_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_event_uuid": string,"read_at"?: string,"user_id": string
                  }
                  Update: {
                    "alert_event_uuid"?: string,"read_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "alert_read_state_alert_event_uuid_fkey"
      columns: ["alert_event_uuid"]
isOneToOne: false
      referencedRelation: "alerts"
      referencedColumns: ["event_uuid"]
    }
                  ]
                },"alert_silences": {
                  Row: {
                    "alert_type": string | null,"created_at": string,"expires_at": string | null,"id": string,"path": string | null,"reason": string,"site_id": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_type"?: string | null,"created_at"?: string,"expires_at"?: string | null,"id"?: string,"path"?: string | null,"reason": string,"site_id"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "alert_type"?: string | null,"created_at"?: string,"expires_at"?: string | null,"id"?: string,"path"?: string | null,"reason"?: string,"site_id"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "alert_silences_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"alerts": {
                  Row: {
                    "acknowledged_at": string | null,"assigned_to": string | null,"created_at": string | null,"dedup_key": string,"description": string,"details": Json | null,"detected_at": string,"domain": string,"event_type": string,"event_uuid": string,"ip_reputation_processed": boolean,"last_seen_at": string | null,"metrics": Json | null,"occurred_at": string,"orphan_organization_id": string | null,"remediation": NonNullable<Json>,"resolution_note": string | null,"resolution_type": string | null,"resolved_at": string | null,"resolved_by": string | null,"scheduled_deletion_at": string | null,"severity": string,"site_id": string | null,"source": Json | null,"status": string,"summary": string,"trace": Json | null,"ui": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string | null,"assigned_to"?: string | null,"created_at"?: string | null,"dedup_key": string,"description": string,"details"?: Json | null,"detected_at": string,"domain": string,"event_type": string,"event_uuid": string,"ip_reputation_processed"?: boolean,"last_seen_at"?: string | null,"metrics"?: Json | null,"occurred_at": string,"orphan_organization_id"?: string | null,"remediation": NonNullable<Json>,"resolution_note"?: string | null,"resolution_type"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"scheduled_deletion_at"?: string | null,"severity": string,"site_id"?: string | null,"source"?: Json | null,"status"?: string,"summary": string,"trace"?: Json | null,"ui"?: Json | null
                  }
                  Update: {
                    "acknowledged_at"?: string | null,"assigned_to"?: string | null,"created_at"?: string | null,"dedup_key"?: string,"description"?: string,"details"?: Json | null,"detected_at"?: string,"domain"?: string,"event_type"?: string,"event_uuid"?: string,"ip_reputation_processed"?: boolean,"last_seen_at"?: string | null,"metrics"?: Json | null,"occurred_at"?: string,"orphan_organization_id"?: string | null,"remediation"?: NonNullable<Json>,"resolution_note"?: string | null,"resolution_type"?: string | null,"resolved_at"?: string | null,"resolved_by"?: string | null,"scheduled_deletion_at"?: string | null,"severity"?: string,"site_id"?: string | null,"source"?: Json | null,"status"?: string,"summary"?: string,"trace"?: Json | null,"ui"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "alerts_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"announcement_dismissals": {
                  Row: {
                    "announcement_id": string,"dismissed_at": string,"id": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_id": string,"dismissed_at"?: string,"id"?: string,"user_id": string
                  }
                  Update: {
                    "announcement_id"?: string,"dismissed_at"?: string,"id"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "announcement_dismissals_announcement_id_fkey"
      columns: ["announcement_id"]
isOneToOne: false
      referencedRelation: "update_announcements"
      referencedColumns: ["id"]
    }
                  ]
                },"api_usage_logs": {
                  Row: {
                    "created_at": string,"endpoint": string,"id": string,"ip_address": unknown,"method": string,"rate_limited": boolean | null,"request_size": number | null,"response_size": number | null,"response_time": number | null,"status_code": number | null,"user_agent": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"endpoint": string,"id"?: string,"ip_address"?: unknown,"method": string,"rate_limited"?: boolean | null,"request_size"?: number | null,"response_size"?: number | null,"response_time"?: number | null,"status_code"?: number | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"endpoint"?: string,"id"?: string,"ip_address"?: unknown,"method"?: string,"rate_limited"?: boolean | null,"request_size"?: number | null,"response_size"?: number | null,"response_time"?: number | null,"status_code"?: number | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"backup_jobs": {
                  Row: {
                    "backup_type": string,"completed_at": string | null,"created_at": string,"error_message": string | null,"expires_at": string,"file_path": string | null,"file_size": number | null,"id": string,"started_at": string | null,"status": string,"tables_included": (string)[] | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "backup_type": string,"completed_at"?: string | null,"created_at"?: string,"error_message"?: string | null,"expires_at"?: string,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"started_at"?: string | null,"status"?: string,"tables_included"?: (string)[] | null,"user_id": string
                  }
                  Update: {
                    "backup_type"?: string,"completed_at"?: string | null,"created_at"?: string,"error_message"?: string | null,"expires_at"?: string,"file_path"?: string | null,"file_size"?: number | null,"id"?: string,"started_at"?: string | null,"status"?: string,"tables_included"?: (string)[] | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"blocked_email_domains": {
                  Row: {
                    "created_at": string,"domain": string,"match_subdomains": boolean,"reason": string | null,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"domain": string,"match_subdomains"?: boolean,"reason"?: string | null,"source": string
                  }
                  Update: {
                    "created_at"?: string,"domain"?: string,"match_subdomains"?: boolean,"reason"?: string | null,"source"?: string
                  }
                  Relationships: [
                    
                  ]
                },"blocked_ips": {
                  Row: {
                    "alert_id": string | null,"block_duration": string,"blocked_at": string,"blocked_by_user_id": string,"created_at": string,"duration_seconds": number | null,"expires_at": string | null,"id": string,"ip_address": unknown,"is_active": boolean,"reason": string,"site_id": string | null,"sync_status": string,"unblock_reason": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_id"?: string | null,"block_duration": string,"blocked_at"?: string,"blocked_by_user_id": string,"created_at"?: string,"duration_seconds"?: number | null,"expires_at"?: string | null,"id"?: string,"ip_address": unknown,"is_active"?: boolean,"reason"?: string,"site_id"?: string | null,"sync_status"?: string,"unblock_reason"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "alert_id"?: string | null,"block_duration"?: string,"blocked_at"?: string,"blocked_by_user_id"?: string,"created_at"?: string,"duration_seconds"?: number | null,"expires_at"?: string | null,"id"?: string,"ip_address"?: unknown,"is_active"?: boolean,"reason"?: string,"site_id"?: string | null,"sync_status"?: string,"unblock_reason"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "blocked_ips_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"bulk_pairing_attempts": {
                  Row: {
                    "batch_id": string,"created_at": string,"domain": string,"error_code": string | null,"id": string,"message": string | null,"metadata": NonNullable<Json>,"site_id": string | null,"status": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"created_at"?: string,"domain": string,"error_code"?: string | null,"id"?: string,"message"?: string | null,"metadata"?: NonNullable<Json>,"site_id"?: string | null,"status": string,"updated_at"?: string
                  }
                  Update: {
                    "batch_id"?: string,"created_at"?: string,"domain"?: string,"error_code"?: string | null,"id"?: string,"message"?: string | null,"metadata"?: NonNullable<Json>,"site_id"?: string | null,"status"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bulk_pairing_attempts_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "bulk_pairing_batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "bulk_pairing_attempts_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"bulk_pairing_batches": {
                  Row: {
                    "allowed_domains": (string)[],"allowed_ip_cidrs": (string)[],"created_at": string,"expires_at": string,"id": string,"key_hash": string,"key_preview": string,"max_sites": number,"name": string,"organization_id": string | null,"status": string,"template_id": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "allowed_domains"?: (string)[],"allowed_ip_cidrs"?: (string)[],"created_at"?: string,"expires_at": string,"id"?: string,"key_hash": string,"key_preview": string,"max_sites"?: number,"name"?: string,"organization_id"?: string | null,"status"?: string,"template_id"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "allowed_domains"?: (string)[],"allowed_ip_cidrs"?: (string)[],"created_at"?: string,"expires_at"?: string,"id"?: string,"key_hash"?: string,"key_preview"?: string,"max_sites"?: number,"name"?: string,"organization_id"?: string | null,"status"?: string,"template_id"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "bulk_pairing_batches_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "domain_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"capacity_alert_state": {
                  Row: {
                    "alerts_sent_total": number,"current_status": string,"id": boolean,"last_alert_status": string | null,"last_alerted_at": string | null,"last_metrics": Json | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerts_sent_total"?: number,"current_status"?: string,"id"?: boolean,"last_alert_status"?: string | null,"last_alerted_at"?: string | null,"last_metrics"?: Json | null,"updated_at"?: string
                  }
                  Update: {
                    "alerts_sent_total"?: number,"current_status"?: string,"id"?: boolean,"last_alert_status"?: string | null,"last_alerted_at"?: string | null,"last_metrics"?: Json | null,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"delegated_login_tokens": {
                  Row: {
                    "correlation_id": string | null,"expires_at": string,"id": string,"issue_ip": unknown,"issue_user_agent": string | null,"issued_at": string,"issued_by": string | null,"metadata": NonNullable<Json>,"organization_id": string | null,"redeem_ip": unknown,"redeem_user_agent": string | null,"redeemed_at": string | null,"site_id": string,"status": string,"target_wp_login": string | null,"target_wp_user_id": number | null,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "correlation_id"?: string | null,"expires_at": string,"id"?: string,"issue_ip"?: unknown,"issue_user_agent"?: string | null,"issued_at"?: string,"issued_by"?: string | null,"metadata"?: NonNullable<Json>,"organization_id"?: string | null,"redeem_ip"?: unknown,"redeem_user_agent"?: string | null,"redeemed_at"?: string | null,"site_id": string,"status"?: string,"target_wp_login"?: string | null,"target_wp_user_id"?: number | null,"token_hash": string
                  }
                  Update: {
                    "correlation_id"?: string | null,"expires_at"?: string,"id"?: string,"issue_ip"?: unknown,"issue_user_agent"?: string | null,"issued_at"?: string,"issued_by"?: string | null,"metadata"?: NonNullable<Json>,"organization_id"?: string | null,"redeem_ip"?: unknown,"redeem_user_agent"?: string | null,"redeemed_at"?: string | null,"site_id"?: string,"status"?: string,"target_wp_login"?: string | null,"target_wp_user_id"?: number | null,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "delegated_login_tokens_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "delegated_login_tokens_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"domain_templates": {
                  Row: {
                    "blocked_ips_snapshot": Json | null,"created_at": string,"description": string | null,"hardening_config": Json | null,"id": string,"include_blocked_ips": boolean,"include_whitelist": boolean,"is_default": boolean,"mitigation_rules": Json | null,"name": string,"organization_id": string | null,"updated_at": string,"user_id": string,"whitelist_snapshot": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "blocked_ips_snapshot"?: Json | null,"created_at"?: string,"description"?: string | null,"hardening_config"?: Json | null,"id"?: string,"include_blocked_ips"?: boolean,"include_whitelist"?: boolean,"is_default"?: boolean,"mitigation_rules"?: Json | null,"name": string,"organization_id"?: string | null,"updated_at"?: string,"user_id": string,"whitelist_snapshot"?: Json | null
                  }
                  Update: {
                    "blocked_ips_snapshot"?: Json | null,"created_at"?: string,"description"?: string | null,"hardening_config"?: Json | null,"id"?: string,"include_blocked_ips"?: boolean,"include_whitelist"?: boolean,"is_default"?: boolean,"mitigation_rules"?: Json | null,"name"?: string,"organization_id"?: string | null,"updated_at"?: string,"user_id"?: string,"whitelist_snapshot"?: Json | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "domain_templates_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"heartbeats": {
                  Row: {
                    "created_at": string,"error_message": string | null,"id": string,"latency_ms": number | null,"php_version": string | null,"plugin_version": string | null,"site_id": string,"status": string,"wordpress_version": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"error_message"?: string | null,"id"?: string,"latency_ms"?: number | null,"php_version"?: string | null,"plugin_version"?: string | null,"site_id": string,"status": string,"wordpress_version"?: string | null
                  }
                  Update: {
                    "created_at"?: string,"error_message"?: string | null,"id"?: string,"latency_ms"?: number | null,"php_version"?: string | null,"plugin_version"?: string | null,"site_id"?: string,"status"?: string,"wordpress_version"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "heartbeats_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"ip_reputation": {
                  Row: {
                    "alerts_critical": number,"alerts_high": number,"alerts_low": number,"alerts_medium": number,"created_at": string,"domains": (string)[],"event_types": (string)[],"first_seen_at": string,"id": string,"ip_address": string,"last_seen_at": string,"organization_id": string,"site_ids": (string)[],"sites_affected": number,"total_alerts": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alerts_critical"?: number,"alerts_high"?: number,"alerts_low"?: number,"alerts_medium"?: number,"created_at"?: string,"domains"?: (string)[],"event_types"?: (string)[],"first_seen_at"?: string,"id"?: string,"ip_address": string,"last_seen_at"?: string,"organization_id": string,"site_ids"?: (string)[],"sites_affected"?: number,"total_alerts"?: number,"updated_at"?: string
                  }
                  Update: {
                    "alerts_critical"?: number,"alerts_high"?: number,"alerts_low"?: number,"alerts_medium"?: number,"created_at"?: string,"domains"?: (string)[],"event_types"?: (string)[],"first_seen_at"?: string,"id"?: string,"ip_address"?: string,"last_seen_at"?: string,"organization_id"?: string,"site_ids"?: (string)[],"sites_affected"?: number,"total_alerts"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ip_reputation_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"join_requests": {
                  Row: {
                    "created_at": string,"deny_reason": string | null,"id": string,"organization_id": string,"reviewed_at": string | null,"reviewed_by": string | null,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"deny_reason"?: string | null,"id"?: string,"organization_id": string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"deny_reason"?: string | null,"id"?: string,"organization_id"?: string,"reviewed_at"?: string | null,"reviewed_by"?: string | null,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "join_requests_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"linking_tokens": {
                  Row: {
                    "expires_at": string,"id": string,"issue_ip": unknown,"issue_user_agent": string | null,"issued_at": string,"issued_by": string | null,"metadata": NonNullable<Json>,"organization_id": string | null,"redeem_ip": unknown,"redeem_user_agent": string | null,"redeemed_at": string | null,"site_id": string,"status": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "expires_at": string,"id"?: string,"issue_ip"?: unknown,"issue_user_agent"?: string | null,"issued_at"?: string,"issued_by"?: string | null,"metadata"?: NonNullable<Json>,"organization_id"?: string | null,"redeem_ip"?: unknown,"redeem_user_agent"?: string | null,"redeemed_at"?: string | null,"site_id": string,"status"?: string,"token_hash": string
                  }
                  Update: {
                    "expires_at"?: string,"id"?: string,"issue_ip"?: unknown,"issue_user_agent"?: string | null,"issued_at"?: string,"issued_by"?: string | null,"metadata"?: NonNullable<Json>,"organization_id"?: string | null,"redeem_ip"?: unknown,"redeem_user_agent"?: string | null,"redeemed_at"?: string | null,"site_id"?: string,"status"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "linking_tokens_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "linking_tokens_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"login_attempts": {
                  Row: {
                    "attempt_type": string,"created_at": string,"id": string,"identifier": string,"ip_address": unknown,"metadata": Json | null,"success": boolean,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "attempt_type": string,"created_at"?: string,"id"?: string,"identifier": string,"ip_address"?: unknown,"metadata"?: Json | null,"success"?: boolean,"user_agent"?: string | null
                  }
                  Update: {
                    "attempt_type"?: string,"created_at"?: string,"id"?: string,"identifier"?: string,"ip_address"?: unknown,"metadata"?: Json | null,"success"?: boolean,"user_agent"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"manual_alert_group_members": {
                  Row: {
                    "added_at": string | null,"alert_id": string,"group_id": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string | null,"alert_id": string,"group_id": string,"id"?: string
                  }
                  Update: {
                    "added_at"?: string | null,"alert_id"?: string,"group_id"?: string,"id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "manual_alert_group_members_alert_id_fkey"
      columns: ["alert_id"]
isOneToOne: false
      referencedRelation: "alerts"
      referencedColumns: ["event_uuid"]
    },{
      foreignKeyName: "manual_alert_group_members_group_id_fkey"
      columns: ["group_id"]
isOneToOne: false
      referencedRelation: "manual_alert_groups"
      referencedColumns: ["id"]
    }
                  ]
                },"manual_alert_groups": {
                  Row: {
                    "acknowledged_at": string | null,"alert_count": number | null,"assigned_to": string | null,"auto_group_key": string | null,"auto_group_kind": string | null,"color": string | null,"created_at": string | null,"description": string | null,"first_seen_at": string | null,"id": string,"last_seen_at": string | null,"name": string,"resolved_at": string | null,"site_id": string | null,"status": string,"updated_at": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acknowledged_at"?: string | null,"alert_count"?: number | null,"assigned_to"?: string | null,"auto_group_key"?: string | null,"auto_group_kind"?: string | null,"color"?: string | null,"created_at"?: string | null,"description"?: string | null,"first_seen_at"?: string | null,"id"?: string,"last_seen_at"?: string | null,"name": string,"resolved_at"?: string | null,"site_id"?: string | null,"status"?: string,"updated_at"?: string | null,"user_id": string
                  }
                  Update: {
                    "acknowledged_at"?: string | null,"alert_count"?: number | null,"assigned_to"?: string | null,"auto_group_key"?: string | null,"auto_group_kind"?: string | null,"color"?: string | null,"created_at"?: string | null,"description"?: string | null,"first_seen_at"?: string | null,"id"?: string,"last_seen_at"?: string | null,"name"?: string,"resolved_at"?: string | null,"site_id"?: string | null,"status"?: string,"updated_at"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "manual_alert_groups_assigned_to_fkey"
      columns: ["assigned_to"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "manual_alert_groups_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"mitigation_logs": {
                  Row: {
                    "action": string,"alert_id": string | null,"created_at": string | null,"details": Json | null,"duration": string | null,"duration_seconds": number | null,"executed_by": string | null,"id": string,"ip_address": unknown,"site_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"alert_id"?: string | null,"created_at"?: string | null,"details"?: Json | null,"duration"?: string | null,"duration_seconds"?: number | null,"executed_by"?: string | null,"id"?: string,"ip_address": unknown,"site_id"?: string | null
                  }
                  Update: {
                    "action"?: string,"alert_id"?: string | null,"created_at"?: string | null,"details"?: Json | null,"duration"?: string | null,"duration_seconds"?: number | null,"executed_by"?: string | null,"id"?: string,"ip_address"?: unknown,"site_id"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "mitigation_logs_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"notification_rules": {
                  Row: {
                    "conditions": NonNullable<Json>,"created_at": string,"digest_day": number | null,"digest_frequency": string | null,"digest_hour": number | null,"email_body": string | null,"email_subject": string | null,"enabled": boolean,"id": string,"last_digest_run": string | null,"name": string,"next_digest_run": string | null,"organization_id": string,"recipients": (string)[],"rule_type": string,"smtp_account_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "conditions"?: NonNullable<Json>,"created_at"?: string,"digest_day"?: number | null,"digest_frequency"?: string | null,"digest_hour"?: number | null,"email_body"?: string | null,"email_subject"?: string | null,"enabled"?: boolean,"id"?: string,"last_digest_run"?: string | null,"name": string,"next_digest_run"?: string | null,"organization_id": string,"recipients"?: (string)[],"rule_type": string,"smtp_account_id": string,"updated_at"?: string
                  }
                  Update: {
                    "conditions"?: NonNullable<Json>,"created_at"?: string,"digest_day"?: number | null,"digest_frequency"?: string | null,"digest_hour"?: number | null,"email_body"?: string | null,"email_subject"?: string | null,"enabled"?: boolean,"id"?: string,"last_digest_run"?: string | null,"name"?: string,"next_digest_run"?: string | null,"organization_id"?: string,"recipients"?: (string)[],"rule_type"?: string,"smtp_account_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notification_rules_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "notification_rules_smtp_account_id_fkey"
      columns: ["smtp_account_id"]
isOneToOne: false
      referencedRelation: "smtp_accounts"
      referencedColumns: ["id"]
    }
                  ]
                },"organization_settings": {
                  Row: {
                    "created_at": string | null,"id": string,"organization_id": string,"setting_key": string,"setting_value": NonNullable<Json>,"updated_at": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string | null,"id"?: string,"organization_id": string,"setting_key": string,"setting_value"?: NonNullable<Json>,"updated_at"?: string | null
                  }
                  Update: {
                    "created_at"?: string | null,"id"?: string,"organization_id"?: string,"setting_key"?: string,"setting_value"?: NonNullable<Json>,"updated_at"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "organization_settings_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organization_whitelist_policies": {
                  Row: {
                    "entries": NonNullable<Json>,"organization_id": string,"revision": number,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "entries"?: NonNullable<Json>,"organization_id": string,"revision"?: number,"updated_at"?: string
                  }
                  Update: {
                    "entries"?: NonNullable<Json>,"organization_id"?: string,"revision"?: number,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "organization_whitelist_policies_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: true
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"organizations": {
                  Row: {
                    "created_at": string,"founder_user_id": string | null,"id": string,"join_password": string,"name": string,"siem_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"founder_user_id"?: string | null,"id"?: string,"join_password"?: string,"name": string,"siem_id": string,"updated_at"?: string
                  }
                  Update: {
                    "created_at"?: string,"founder_user_id"?: string | null,"id"?: string,"join_password"?: string,"name"?: string,"siem_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"platform_admins": {
                  Row: {
                    "created_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"profiles": {
                  Row: {
                    "avatar_url": string | null,"company": string | null,"created_at": string,"email": string | null,"email_verified": boolean,"full_name": string | null,"id": string,"is_active": boolean,"is_demo": boolean,"is_internal": boolean,"language": string,"organization_id": string | null,"phone": string | null,"position": string | null,"updated_at": string,"user_id": string,"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "avatar_url"?: string | null,"company"?: string | null,"created_at"?: string,"email"?: string | null,"email_verified"?: boolean,"full_name"?: string | null,"id"?: string,"is_active"?: boolean,"is_demo"?: boolean,"is_internal"?: boolean,"language"?: string,"organization_id"?: string | null,"phone"?: string | null,"position"?: string | null,"updated_at"?: string,"user_id": string,"username"?: string | null
                  }
                  Update: {
                    "avatar_url"?: string | null,"company"?: string | null,"created_at"?: string,"email"?: string | null,"email_verified"?: boolean,"full_name"?: string | null,"id"?: string,"is_active"?: boolean,"is_demo"?: boolean,"is_internal"?: boolean,"language"?: string,"organization_id"?: string | null,"phone"?: string | null,"position"?: string | null,"updated_at"?: string,"user_id"?: string,"username"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"report_automations": {
                  Row: {
                    "created_at": string,"day_of_execution": number | null,"email_body": string | null,"email_enabled": boolean | null,"email_subject": string | null,"enabled": boolean | null,"frequency": string,"hour_of_execution": number | null,"id": string,"last_run": string | null,"minute_of_execution": number | null,"name": string,"next_run": string | null,"organization_id": string | null,"period_type": string | null,"recipients": (string)[] | null,"report_filename": string | null,"report_format": string | null,"site_ids": (string)[] | null,"smtp_account_id": string | null,"template_id": string,"timezone": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"day_of_execution"?: number | null,"email_body"?: string | null,"email_enabled"?: boolean | null,"email_subject"?: string | null,"enabled"?: boolean | null,"frequency"?: string,"hour_of_execution"?: number | null,"id"?: string,"last_run"?: string | null,"minute_of_execution"?: number | null,"name": string,"next_run"?: string | null,"organization_id"?: string | null,"period_type"?: string | null,"recipients"?: (string)[] | null,"report_filename"?: string | null,"report_format"?: string | null,"site_ids"?: (string)[] | null,"smtp_account_id"?: string | null,"template_id": string,"timezone"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"day_of_execution"?: number | null,"email_body"?: string | null,"email_enabled"?: boolean | null,"email_subject"?: string | null,"enabled"?: boolean | null,"frequency"?: string,"hour_of_execution"?: number | null,"id"?: string,"last_run"?: string | null,"minute_of_execution"?: number | null,"name"?: string,"next_run"?: string | null,"organization_id"?: string | null,"period_type"?: string | null,"recipients"?: (string)[] | null,"report_filename"?: string | null,"report_format"?: string | null,"site_ids"?: (string)[] | null,"smtp_account_id"?: string | null,"template_id"?: string,"timezone"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "report_automations_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "report_automations_smtp_account_id_fkey"
      columns: ["smtp_account_id"]
isOneToOne: false
      referencedRelation: "smtp_accounts"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "report_automations_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "report_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"report_delivery_log": {
                  Row: {
                    "automation_id": string | null,"created_at": string,"download_url": string | null,"error_message": string | null,"file_size": number | null,"generation_params": NonNullable<Json>,"id": string,"organization_id": string,"period_end": string | null,"period_start": string | null,"recipients": (string)[] | null,"report_format": string,"report_name": string,"send_status": string,"sites_filter": (string)[] | null
                  }
                  ComputedFields: never
                  Insert: {
                    "automation_id"?: string | null,"created_at"?: string,"download_url"?: string | null,"error_message"?: string | null,"file_size"?: number | null,"generation_params"?: NonNullable<Json>,"id"?: string,"organization_id": string,"period_end"?: string | null,"period_start"?: string | null,"recipients"?: (string)[] | null,"report_format"?: string,"report_name": string,"send_status"?: string,"sites_filter"?: (string)[] | null
                  }
                  Update: {
                    "automation_id"?: string | null,"created_at"?: string,"download_url"?: string | null,"error_message"?: string | null,"file_size"?: number | null,"generation_params"?: NonNullable<Json>,"id"?: string,"organization_id"?: string,"period_end"?: string | null,"period_start"?: string | null,"recipients"?: (string)[] | null,"report_format"?: string,"report_name"?: string,"send_status"?: string,"sites_filter"?: (string)[] | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "report_delivery_log_automation_id_fkey"
      columns: ["automation_id"]
isOneToOne: false
      referencedRelation: "report_automations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "report_delivery_log_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"report_history": {
                  Row: {
                    "automation_id": string | null,"branding_config": Json | null,"date_range_end": string | null,"date_range_start": string | null,"download_url": string | null,"error_message": string | null,"event_types_filter": (string)[] | null,"file_format": string,"file_size": number | null,"generated_at": string,"generation_type": string | null,"id": string,"name": string,"parameters": NonNullable<Json>,"period_end": string | null,"period_start": string | null,"recipients_sent": (string)[] | null,"report_type": string,"scheduled_report_id": string | null,"sections_config": Json | null,"send_status": string | null,"severity_filter": (string)[] | null,"sites_filter": (string)[] | null,"status": string,"status_filter": (string)[] | null,"template_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "automation_id"?: string | null,"branding_config"?: Json | null,"date_range_end"?: string | null,"date_range_start"?: string | null,"download_url"?: string | null,"error_message"?: string | null,"event_types_filter"?: (string)[] | null,"file_format"?: string,"file_size"?: number | null,"generated_at"?: string,"generation_type"?: string | null,"id"?: string,"name": string,"parameters"?: NonNullable<Json>,"period_end"?: string | null,"period_start"?: string | null,"recipients_sent"?: (string)[] | null,"report_type": string,"scheduled_report_id"?: string | null,"sections_config"?: Json | null,"send_status"?: string | null,"severity_filter"?: (string)[] | null,"sites_filter"?: (string)[] | null,"status"?: string,"status_filter"?: (string)[] | null,"template_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "automation_id"?: string | null,"branding_config"?: Json | null,"date_range_end"?: string | null,"date_range_start"?: string | null,"download_url"?: string | null,"error_message"?: string | null,"event_types_filter"?: (string)[] | null,"file_format"?: string,"file_size"?: number | null,"generated_at"?: string,"generation_type"?: string | null,"id"?: string,"name"?: string,"parameters"?: NonNullable<Json>,"period_end"?: string | null,"period_start"?: string | null,"recipients_sent"?: (string)[] | null,"report_type"?: string,"scheduled_report_id"?: string | null,"sections_config"?: Json | null,"send_status"?: string | null,"severity_filter"?: (string)[] | null,"sites_filter"?: (string)[] | null,"status"?: string,"status_filter"?: (string)[] | null,"template_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "fk_scheduled_report"
      columns: ["scheduled_report_id"]
isOneToOne: false
      referencedRelation: "scheduled_reports"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "report_history_automation_id_fkey"
      columns: ["automation_id"]
isOneToOne: false
      referencedRelation: "report_automations"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "report_history_template_id_fkey"
      columns: ["template_id"]
isOneToOne: false
      referencedRelation: "report_templates"
      referencedColumns: ["id"]
    }
                  ]
                },"report_templates": {
                  Row: {
                    "company_name": string | null,"cover_subtitle": string | null,"cover_title": string | null,"created_at": string,"custom_observations": string | null,"date_format": string,"description": string | null,"footer_text": string | null,"id": string,"is_default": boolean | null,"language": string,"logo_url": string | null,"name": string,"organization_id": string | null,"primary_color": string | null,"secondary_color": string | null,"sections": NonNullable<Json>,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "company_name"?: string | null,"cover_subtitle"?: string | null,"cover_title"?: string | null,"created_at"?: string,"custom_observations"?: string | null,"date_format"?: string,"description"?: string | null,"footer_text"?: string | null,"id"?: string,"is_default"?: boolean | null,"language"?: string,"logo_url"?: string | null,"name": string,"organization_id"?: string | null,"primary_color"?: string | null,"secondary_color"?: string | null,"sections"?: NonNullable<Json>,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "company_name"?: string | null,"cover_subtitle"?: string | null,"cover_title"?: string | null,"created_at"?: string,"custom_observations"?: string | null,"date_format"?: string,"description"?: string | null,"footer_text"?: string | null,"id"?: string,"is_default"?: boolean | null,"language"?: string,"logo_url"?: string | null,"name"?: string,"organization_id"?: string | null,"primary_color"?: string | null,"secondary_color"?: string | null,"sections"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "report_templates_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"scheduled_plan_changes": {
                  Row: {
                    "created_at": string,"effective_on": string,"id": string,"keep_domain_ids": Json | null,"keep_report_ids": Json | null,"notification_3d_sent_at": string | null,"paused_reason": string | null,"status": string,"target_billing_interval": string | null,"target_domains": number,"target_tier_code": string,"timing": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"effective_on": string,"id"?: string,"keep_domain_ids"?: Json | null,"keep_report_ids"?: Json | null,"notification_3d_sent_at"?: string | null,"paused_reason"?: string | null,"status"?: string,"target_billing_interval"?: string | null,"target_domains": number,"target_tier_code": string,"timing": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"effective_on"?: string,"id"?: string,"keep_domain_ids"?: Json | null,"keep_report_ids"?: Json | null,"notification_3d_sent_at"?: string | null,"paused_reason"?: string | null,"status"?: string,"target_billing_interval"?: string | null,"target_domains"?: number,"target_tier_code"?: string,"timing"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"scheduled_reports": {
                  Row: {
                    "config": NonNullable<Json>,"created_at": string,"enabled": boolean,"id": string,"last_run": string | null,"name": string,"next_run": string | null,"recipients": (string)[],"report_type": string,"schedule_cron": string,"template_config": NonNullable<Json>,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"enabled"?: boolean,"id"?: string,"last_run"?: string | null,"name": string,"next_run"?: string | null,"recipients"?: (string)[],"report_type": string,"schedule_cron": string,"template_config"?: NonNullable<Json>,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "config"?: NonNullable<Json>,"created_at"?: string,"enabled"?: boolean,"id"?: string,"last_run"?: string | null,"name"?: string,"next_run"?: string | null,"recipients"?: (string)[],"report_type"?: string,"schedule_cron"?: string,"template_config"?: NonNullable<Json>,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"security_audit_log": {
                  Row: {
                    "action_type": string,"correlation_id": string | null,"created_at": string,"id": string,"ip_address": unknown,"metadata": Json | null,"resource_id": string | null,"resource_type": string | null,"risk_score": number | null,"session_id": string | null,"user_agent": string | null,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action_type": string,"correlation_id"?: string | null,"created_at"?: string,"id"?: string,"ip_address"?: unknown,"metadata"?: Json | null,"resource_id"?: string | null,"resource_type"?: string | null,"risk_score"?: number | null,"session_id"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Update: {
                    "action_type"?: string,"correlation_id"?: string | null,"created_at"?: string,"id"?: string,"ip_address"?: unknown,"metadata"?: Json | null,"resource_id"?: string | null,"resource_type"?: string | null,"risk_score"?: number | null,"session_id"?: string | null,"user_agent"?: string | null,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"security_events": {
                  Row: {
                    "auto_resolved": boolean | null,"created_at": string,"description": string,"event_type": string,"id": string,"metadata": Json | null,"resolved_at": string | null,"severity": string,"source_ip": unknown,"user_id": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_resolved"?: boolean | null,"created_at"?: string,"description": string,"event_type": string,"id"?: string,"metadata"?: Json | null,"resolved_at"?: string | null,"severity"?: string,"source_ip"?: unknown,"user_id"?: string | null
                  }
                  Update: {
                    "auto_resolved"?: boolean | null,"created_at"?: string,"description"?: string,"event_type"?: string,"id"?: string,"metadata"?: Json | null,"resolved_at"?: string | null,"severity"?: string,"source_ip"?: unknown,"user_id"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"siem_credentials": {
                  Row: {
                    "created_at": string,"created_by_user_id": string,"expires_at": string | null,"failed_attempts": number | null,"id": string,"is_used": boolean,"last_failed_attempt": string | null,"locked_until": string | null,"organization_id": string,"password_hash": string,"username": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"created_by_user_id": string,"expires_at"?: string | null,"failed_attempts"?: number | null,"id"?: string,"is_used"?: boolean,"last_failed_attempt"?: string | null,"locked_until"?: string | null,"organization_id": string,"password_hash": string,"username": string
                  }
                  Update: {
                    "created_at"?: string,"created_by_user_id"?: string,"expires_at"?: string | null,"failed_attempts"?: number | null,"id"?: string,"is_used"?: boolean,"last_failed_attempt"?: string | null,"locked_until"?: string | null,"organization_id"?: string,"password_hash"?: string,"username"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "siem_credentials_created_by_user_id_fkey"
      columns: ["created_by_user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "siem_credentials_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"siemwp_blacklist": {
                  Row: {
                    "added_by": string | null,"category": string,"created_at": string,"id": string,"ip_address": unknown,"is_active": boolean,"metadata": Json | null,"reason": string,"severity": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "added_by"?: string | null,"category"?: string,"created_at"?: string,"id"?: string,"ip_address": unknown,"is_active"?: boolean,"metadata"?: Json | null,"reason": string,"severity"?: string,"updated_at"?: string
                  }
                  Update: {
                    "added_by"?: string | null,"category"?: string,"created_at"?: string,"id"?: string,"ip_address"?: unknown,"is_active"?: boolean,"metadata"?: Json | null,"reason"?: string,"severity"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"site_auto_update_config": {
                  Row: {
                    "auto_update_plugins": boolean,"auto_update_themes": boolean,"created_at": string,"id": string,"site_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "auto_update_plugins"?: boolean,"auto_update_themes"?: boolean,"created_at"?: string,"id"?: string,"site_id": string,"updated_at"?: string
                  }
                  Update: {
                    "auto_update_plugins"?: boolean,"auto_update_themes"?: boolean,"created_at"?: string,"id"?: string,"site_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_auto_update_config_site_id_fkey"
      columns: ["site_id"]
isOneToOne: true
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_configurations": {
                  Row: {
                    "config_key": string,"config_value": NonNullable<Json>,"created_at": string,"id": string,"site_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config_key": string,"config_value": NonNullable<Json>,"created_at"?: string,"id"?: string,"site_id": string,"updated_at"?: string
                  }
                  Update: {
                    "config_key"?: string,"config_value"?: NonNullable<Json>,"created_at"?: string,"id"?: string,"site_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_configurations_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_connection_checks": {
                  Row: {
                    "checked_at": string | null,"consecutive_failures": number,"first_failure_at": string | null,"http_status": number | null,"lease": string | null,"lease_expires_at": string | null,"notified_kind": string | null,"plugin_verified_at": string | null,"site_id": string,"web_result": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checked_at"?: string | null,"consecutive_failures"?: number,"first_failure_at"?: string | null,"http_status"?: number | null,"lease"?: string | null,"lease_expires_at"?: string | null,"notified_kind"?: string | null,"plugin_verified_at"?: string | null,"site_id": string,"web_result"?: string
                  }
                  Update: {
                    "checked_at"?: string | null,"consecutive_failures"?: number,"first_failure_at"?: string | null,"http_status"?: number | null,"lease"?: string | null,"lease_expires_at"?: string | null,"notified_kind"?: string | null,"plugin_verified_at"?: string | null,"site_id"?: string,"web_result"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_connection_checks_site_id_fkey"
      columns: ["site_id"]
isOneToOne: true
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_credential_rotations": {
                  Row: {
                    "attempts": number,"commit_source": string | null,"committed_at": string | null,"created_at": string,"id": string,"last_attempt_at": string | null,"last_error": string | null,"new_signing_secret": string | null,"new_token": string | null,"site_id": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"commit_source"?: string | null,"committed_at"?: string | null,"created_at"?: string,"id"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"new_signing_secret"?: string | null,"new_token"?: string | null,"site_id": string,"status"?: string
                  }
                  Update: {
                    "attempts"?: number,"commit_source"?: string | null,"committed_at"?: string | null,"created_at"?: string,"id"?: string,"last_attempt_at"?: string | null,"last_error"?: string | null,"new_signing_secret"?: string | null,"new_token"?: string | null,"site_id"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_credential_rotations_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_disconnections": {
                  Row: {
                    "attempts": number,"confirmed_at": string | null,"domain": string | null,"id": string,"push_error": string | null,"reason": string,"requested_at": string,"requested_by": string | null,"site_id": string | null,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "attempts"?: number,"confirmed_at"?: string | null,"domain"?: string | null,"id"?: string,"push_error"?: string | null,"reason"?: string,"requested_at"?: string,"requested_by"?: string | null,"site_id"?: string | null,"token_hash": string
                  }
                  Update: {
                    "attempts"?: number,"confirmed_at"?: string | null,"domain"?: string | null,"id"?: string,"push_error"?: string | null,"reason"?: string,"requested_at"?: string,"requested_by"?: string | null,"site_id"?: string | null,"token_hash"?: string
                  }
                  Relationships: [
                    
                  ]
                },"site_info": {
                  Row: {
                    "created_at": string,"id": string,"last_scan": string,"mysql_version": string | null,"php_version": string | null,"plugins": NonNullable<Json>,"site_id": string,"themes": NonNullable<Json>,"updated_at": string,"wordpress_version": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"last_scan"?: string,"mysql_version"?: string | null,"php_version"?: string | null,"plugins"?: NonNullable<Json>,"site_id": string,"themes"?: NonNullable<Json>,"updated_at"?: string,"wordpress_version": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"last_scan"?: string,"mysql_version"?: string | null,"php_version"?: string | null,"plugins"?: NonNullable<Json>,"site_id"?: string,"themes"?: NonNullable<Json>,"updated_at"?: string,"wordpress_version"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_info_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_request_rules": {
                  Row: {
                    "applied_at": string | null,"applied_revision": number | null,"revision": number,"rules": NonNullable<Json>,"site_id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "applied_at"?: string | null,"applied_revision"?: number | null,"revision"?: number,"rules"?: NonNullable<Json>,"site_id": string,"updated_at"?: string
                  }
                  Update: {
                    "applied_at"?: string | null,"applied_revision"?: number | null,"revision"?: number,"rules"?: NonNullable<Json>,"site_id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_request_rules_site_id_fkey"
      columns: ["site_id"]
isOneToOne: true
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_tokens": {
                  Row: {
                    "created_at": string,"expires_at": string,"id": string,"last_seen_at": string | null,"site_id": string,"token_hash": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at": string,"id"?: string,"last_seen_at"?: string | null,"site_id": string,"token_hash": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string,"id"?: string,"last_seen_at"?: string | null,"site_id"?: string,"token_hash"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_tokens_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"site_update_exclusions": {
                  Row: {
                    "component_slug": string,"component_type": string,"created_at": string | null,"created_by": string,"id": string,"reason": string | null,"site_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "component_slug": string,"component_type": string,"created_at"?: string | null,"created_by": string,"id"?: string,"reason"?: string | null,"site_id": string
                  }
                  Update: {
                    "component_slug"?: string,"component_type"?: string,"created_at"?: string | null,"created_by"?: string,"id"?: string,"reason"?: string | null,"site_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "site_update_exclusions_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"sites": {
                  Row: {
                    "api_key": string,"avatar_url": string | null,"client": string | null,"consecutive_failures": number | null,"contact_email": string | null,"created_at": string,"description": string | null,"domain": string,"environment": string,"health_warnings": NonNullable<Json>,"health_warnings_updated_at": string | null,"heartbeat_timeout_hours": number | null,"id": string,"inactive_reason": string | null,"is_demo": boolean,"last_heartbeat": string | null,"last_sync_at": string | null,"last_sync_error": string | null,"mock_heartbeat_status": string | null,"name": string,"organization_id": string | null,"pair_code": string,"plugin_version": string | null,"signing_secret_revoked_at": string | null,"status": string,"tags": (string)[] | null,"unpair_reason": string | null,"unpaired_at": string | null,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "api_key"?: string,"avatar_url"?: string | null,"client"?: string | null,"consecutive_failures"?: number | null,"contact_email"?: string | null,"created_at"?: string,"description"?: string | null,"domain": string,"environment": string,"health_warnings"?: NonNullable<Json>,"health_warnings_updated_at"?: string | null,"heartbeat_timeout_hours"?: number | null,"id"?: string,"inactive_reason"?: string | null,"is_demo"?: boolean,"last_heartbeat"?: string | null,"last_sync_at"?: string | null,"last_sync_error"?: string | null,"mock_heartbeat_status"?: string | null,"name": string,"organization_id"?: string | null,"pair_code"?: string,"plugin_version"?: string | null,"signing_secret_revoked_at"?: string | null,"status"?: string,"tags"?: (string)[] | null,"unpair_reason"?: string | null,"unpaired_at"?: string | null,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "api_key"?: string,"avatar_url"?: string | null,"client"?: string | null,"consecutive_failures"?: number | null,"contact_email"?: string | null,"created_at"?: string,"description"?: string | null,"domain"?: string,"environment"?: string,"health_warnings"?: NonNullable<Json>,"health_warnings_updated_at"?: string | null,"heartbeat_timeout_hours"?: number | null,"id"?: string,"inactive_reason"?: string | null,"is_demo"?: boolean,"last_heartbeat"?: string | null,"last_sync_at"?: string | null,"last_sync_error"?: string | null,"mock_heartbeat_status"?: string | null,"name"?: string,"organization_id"?: string | null,"pair_code"?: string,"plugin_version"?: string | null,"signing_secret_revoked_at"?: string | null,"status"?: string,"tags"?: (string)[] | null,"unpair_reason"?: string | null,"unpaired_at"?: string | null,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "sites_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"smtp_accounts": {
                  Row: {
                    "created_at": string | null,"encryption": string,"from_email": string,"from_name": string | null,"host": string,"id": string,"label": string,"last_test_at": string | null,"last_test_success": boolean | null,"organization_id": string,"password": string | null,"port": number,"updated_at": string | null,"username": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string | null,"encryption"?: string,"from_email": string,"from_name"?: string | null,"host": string,"id"?: string,"label": string,"last_test_at"?: string | null,"last_test_success"?: boolean | null,"organization_id": string,"password"?: string | null,"port"?: number,"updated_at"?: string | null,"username"?: string | null
                  }
                  Update: {
                    "created_at"?: string | null,"encryption"?: string,"from_email"?: string,"from_name"?: string | null,"host"?: string,"id"?: string,"label"?: string,"last_test_at"?: string | null,"last_test_success"?: boolean | null,"organization_id"?: string,"password"?: string | null,"port"?: number,"updated_at"?: string | null,"username"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "smtp_accounts_organization_id_fkey"
      columns: ["organization_id"]
isOneToOne: false
      referencedRelation: "organizations"
      referencedColumns: ["id"]
    }
                  ]
                },"system_activity_log": {
                  Row: {
                    "activity_type": string,"created_at": string,"description": string,"id": string,"metadata": Json | null
                  }
                  ComputedFields: never
                  Insert: {
                    "activity_type": string,"created_at"?: string,"description": string,"id"?: string,"metadata"?: Json | null
                  }
                  Update: {
                    "activity_type"?: string,"created_at"?: string,"description"?: string,"id"?: string,"metadata"?: Json | null
                  }
                  Relationships: [
                    
                  ]
                },"system_configurations": {
                  Row: {
                    "config_key": string,"config_value": string,"created_at": string,"description": string | null,"id": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "config_key": string,"config_value": string,"created_at"?: string,"description"?: string | null,"id"?: string,"updated_at"?: string
                  }
                  Update: {
                    "config_key"?: string,"config_value"?: string,"created_at"?: string,"description"?: string | null,"id"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    
                  ]
                },"token_audit": {
                  Row: {
                    "action": string,"anomaly_score": number | null,"correlation_id": string | null,"created_at": string,"id": string,"ip_address": unknown,"metadata": Json | null,"site_id": string | null,"token_id": string,"user_agent": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"anomaly_score"?: number | null,"correlation_id"?: string | null,"created_at"?: string,"id"?: string,"ip_address"?: unknown,"metadata"?: Json | null,"site_id"?: string | null,"token_id": string,"user_agent"?: string | null
                  }
                  Update: {
                    "action"?: string,"anomaly_score"?: number | null,"correlation_id"?: string | null,"created_at"?: string,"id"?: string,"ip_address"?: unknown,"metadata"?: Json | null,"site_id"?: string | null,"token_id"?: string,"user_agent"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "token_audit_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                },"update_announcements": {
                  Row: {
                    "announcement_type": string,"content": string,"created_at": string,"id": string,"is_active": boolean,"published_at": string | null,"target_user_id": string | null,"title": string,"version": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "announcement_type"?: string,"content": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"published_at"?: string | null,"target_user_id"?: string | null,"title": string,"version"?: string | null
                  }
                  Update: {
                    "announcement_type"?: string,"content"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"published_at"?: string | null,"target_user_id"?: string | null,"title"?: string,"version"?: string | null
                  }
                  Relationships: [
                    
                  ]
                },"user_notifications": {
                  Row: {
                    "created_at": string,"description": string | null,"id": string,"is_read": boolean,"notification_type": string,"reference_id": string | null,"title": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_read"?: boolean,"notification_type": string,"reference_id"?: string | null,"title": string,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"description"?: string | null,"id"?: string,"is_read"?: boolean,"notification_type"?: string,"reference_id"?: string | null,"title"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_roles": {
                  Row: {
                    "created_at": string,"id": string,"role": Database["public"]['Enums']["app_role"],"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"id"?: string,"role": Database["public"]['Enums']["app_role"],"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"id"?: string,"role"?: Database["public"]['Enums']["app_role"],"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_sessions": {
                  Row: {
                    "created_at": string,"expires_at": string | null,"id": string,"ip_address": unknown,"is_current": boolean,"last_activity": string,"last_failed_login": string | null,"location": string | null,"login_attempts": number | null,"security_flags": Json | null,"session_id": string,"terminated_at": string | null,"user_agent": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"ip_address"?: unknown,"is_current"?: boolean,"last_activity"?: string,"last_failed_login"?: string | null,"location"?: string | null,"login_attempts"?: number | null,"security_flags"?: Json | null,"session_id": string,"terminated_at"?: string | null,"user_agent"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"expires_at"?: string | null,"id"?: string,"ip_address"?: unknown,"is_current"?: boolean,"last_activity"?: string,"last_failed_login"?: string | null,"location"?: string | null,"login_attempts"?: number | null,"security_flags"?: Json | null,"session_id"?: string,"terminated_at"?: string | null,"user_agent"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"user_subscriptions": {
                  Row: {
                    "active_domains": number,"created_at": string,"current_reports_count": number,"id": string,"max_domains": number,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "active_domains"?: number,"created_at"?: string,"current_reports_count"?: number,"id"?: string,"max_domains"?: number,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "active_domains"?: number,"created_at"?: string,"current_reports_count"?: number,"id"?: string,"max_domains"?: number,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    
                  ]
                },"wordpress_alerts": {
                  Row: {
                    "alert_type": string,"assigned_to": string | null,"created_at": string,"description": string | null,"id": string,"metadata": Json | null,"mitigation_duration": string | null,"mitigation_executed_at": string | null,"mitigation_status": string | null,"resolution_note": string | null,"severity": string,"site_id": string,"status": string,"title": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "alert_type": string,"assigned_to"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"metadata"?: Json | null,"mitigation_duration"?: string | null,"mitigation_executed_at"?: string | null,"mitigation_status"?: string | null,"resolution_note"?: string | null,"severity": string,"site_id": string,"status"?: string,"title": string,"updated_at"?: string
                  }
                  Update: {
                    "alert_type"?: string,"assigned_to"?: string | null,"created_at"?: string,"description"?: string | null,"id"?: string,"metadata"?: Json | null,"mitigation_duration"?: string | null,"mitigation_executed_at"?: string | null,"mitigation_status"?: string | null,"resolution_note"?: string | null,"severity"?: string,"site_id"?: string,"status"?: string,"title"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "wordpress_alerts_assigned_to_fkey"
      columns: ["assigned_to"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["user_id"]
    },{
      foreignKeyName: "wordpress_alerts_site_id_fkey"
      columns: ["site_id"]
isOneToOne: false
      referencedRelation: "sites"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "admin_organization_summaries":
{ Args: Record<PropertyKey, never>; Returns: {
              "active_domain_count": number,"created_at": string,"domain_count": number,"member_count": number,"organization_id": string,"organization_name": string,"siem_id": string
            }[]
                           },
"alert_group_member_state":
{ Args: { "p_group_id": string }; Returns: {
              "aggregate_status": string,"member_count": number
            }[]
                           },
"approve_join_request":
{ Args: { "p_request_id": string,"p_reviewer": string }; Returns: Json
                           },
"assert_session_mfa_satisfied":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"batch_upsert_ip_reputation":
{ Args: { "p_critical": number,"p_domains": (string)[],"p_event_types": (string)[],"p_first_seen": string,"p_high": number,"p_ip": string,"p_last_seen": string,"p_low": number,"p_medium": number,"p_org_id": string,"p_site_ids": (string)[],"p_total": number }; Returns: undefined
                           },
"caller_can_manage_site":
{ Args: { "_site_id": string }; Returns: boolean
                           },
"can_manage_siem":
{ Args: { "_user_id": string }; Returns: boolean
                           },
"can_read_site_secrets":
{ Args: { "p_site_id": string }; Returns: boolean
                           },
"canonical_block_target":
{ Args: { "value": unknown }; Returns: unknown
                           },
"claim_due_connection_checks":
{ Args: { "p_default_hours"?: number }; Returns: Json[]
                           },
"cleanup_alerts_by_retention":
{ Args: Record<PropertyKey, never>; Returns: {
              "alerts_deleted": number,"tier_code": string,"users_affected": number
            }[]
                           },
"cleanup_expired_backups":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"cleanup_expired_dedup_cache":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_expired_ip_blocks":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_expired_silences":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_ip_reputation_stale":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_old_audit_logs":
{ Args: Record<PropertyKey, never>; Returns: {
              "api_usage_deleted": number,"security_audit_deleted": number,"system_activity_deleted": number,"token_audit_deleted": number
            }[]
                           },
"cleanup_old_heartbeats":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_old_login_attempts":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_old_system_activity_log":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_reports_by_limit":
{ Args: { "_user_id": string }; Returns: number
                           },
"cleanup_scheduled_alert_deletions":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"cleanup_site_disconnections":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"commit_site_credential_rotation":
{ Args: { "p_rotation_id": string,"p_source": string }; Returns: boolean
                           },
"current_user_can_access_report_sites":
{ Args: { "p_sites_filter": (string)[] }; Returns: boolean
                           },
"current_user_can_manage_report_history":
{ Args: { "p_automation_id": string,"p_scheduled_report_id": string,"p_sites_filter": (string)[],"p_user_id": string }; Returns: boolean
                           },
"current_user_can_manage_site":
{ Args: { "p_site_id": string }; Returns: boolean
                           },
"current_user_can_read_report_history":
{ Args: { "p_automation_id": string,"p_scheduled_report_id": string,"p_sites_filter": (string)[],"p_user_id": string }; Returns: boolean
                           },
"current_user_can_read_site":
{ Args: { "p_site_id": string }; Returns: boolean
                           },
"current_user_is_platform_admin":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"current_user_org_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"delete_organization_cascade":
{ Args: { "p_org_id": string }; Returns: Json
                           },
"domain_quota_authoritative":
{ Args: { "_lock_member_profiles"?: boolean,"_owner": string }; Returns: Json
                           },
"domain_quota_org_key":
{ Args: { "_owner": string }; Returns: string
                           },
"email_domain_is_blocked":
{ Args: { "p_email": string }; Returns: boolean
                           },
"enforce_subscription_limits_for_user":
{ Args: { "_force"?: boolean,"_user_id": string }; Returns: Json
                           },
"extract_ip_from_alert":
{ Args: { "p_description": string,"p_details": Json,"p_source": Json,"p_summary": string }; Returns: string
                           },
"fail_site_credential_rotation":
{ Args: { "p_error": string,"p_rotation_id": string }; Returns: boolean
                           },
"finish_connection_check":
{ Args: { "p_http": number,"p_lease": string,"p_reference": string,"p_site": string,"p_verified": boolean,"p_web": string }; Returns: Json
                           },
"generate_siem_id":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_capacity_metrics":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"get_domain_quota":
{ Args: { "_user_id": string }; Returns: Json
                           },
"get_manual_groups_with_alerts":
{ Args: { "p_site_id"?: string }; Returns: {
              "acknowledged_at": string,"alert_count": number,"alerts": Json,"color": string,"created_at": string,"description": string,"id": string,"name": string,"open_count": number,"resolved_at": string,"site_id": string,"status": string,"updated_at": string
            }[]
                           },
"get_new_user_notify_secret":
{ Args: Record<PropertyKey, never>; Returns: string
                           },
"get_platform_metrics":
{ Args: { "p_date_from"?: string,"p_date_to"?: string }; Returns: Json
                           },
"get_report_alert_stats":
{ Args: { "p_date_end": string,"p_date_start": string,"p_site_ids": (string)[] }; Returns: Json
                           },
"get_siem_alert_metrics":
{ Args: { "p_excluded_event_types"?: (string)[],"p_site_id"?: string,"p_site_ids"?: (string)[] }; Returns: {
              "alerts_last_24h": number,"critical_alerts": number,"high_alerts": number,"info_alerts": number,"low_alerts": number,"medium_alerts": number,"open_alerts": number,"resolved_alerts": number,"total_alerts": number,"total_groups": number
            }[]
                           },
"get_siem_alerts_page":
{ Args: { "p_country"?: (string)[],"p_date_from"?: string,"p_date_to"?: string,"p_domain"?: (string)[],"p_event_type"?: (string)[],"p_exclude_grouped"?: boolean,"p_excluded_event_types"?: (string)[],"p_info_separation"?: boolean,"p_limit"?: number,"p_offset"?: number,"p_read"?: boolean,"p_retention_cutoff"?: string,"p_search"?: string,"p_severity"?: (string)[],"p_site_id"?: string,"p_site_ids"?: (string)[],"p_status"?: (string)[] }; Returns: {
              "alert": Json,"read_at": string,"total_count": number
            }[]
                           },
"get_siem_overview_data":
{ Args: { "p_date_from"?: string,"p_date_to"?: string,"p_excluded_event_types"?: (string)[],"p_site_id"?: string,"p_site_ids"?: (string)[] }; Returns: Json
                           },
"get_site_secrets":
{ Args: { "p_site_id": string }; Returns: {
              "api_key": string,"pair_code": string
            }[]
                           },
"get_sites_alert_metrics":
{ Args: Record<PropertyKey, never>; Returns: {
              "critical_open_alerts": number,"open_alerts": number,"site_id": string,"total_alerts": number
            }[]
                           },
"get_smtp_account_options":
{ Args: Record<PropertyKey, never>; Returns: {
              "created_at": string,"encryption": string,"from_email": string,"from_name": string,"has_password": boolean,"host": string,"id": string,"label": string,"last_test_at": string,"last_test_success": boolean,"organization_id": string,"port": number,"updated_at": string,"username": string
            }[]
                           },
"get_unread_alert_counts":
{ Args: { "excluded_event_types"?: (string)[],"site_ids": (string)[] }; Returns: {
              "info_count": number,"security_count": number,"site_id": string
            }[]
                           },
"get_visible_sites":
{ Args: Record<PropertyKey, never>; Returns: {
              "api_key": string,
"avatar_url": string | null,
"client": string | null,
"consecutive_failures": number | null,
"contact_email": string | null,
"created_at": string,
"description": string | null,
"domain": string,
"environment": string,
"health_warnings": NonNullable<Json>,
"health_warnings_updated_at": string | null,
"heartbeat_timeout_hours": number | null,
"id": string,
"inactive_reason": string | null,
"is_demo": boolean,
"last_heartbeat": string | null,
"last_sync_at": string | null,
"last_sync_error": string | null,
"mock_heartbeat_status": string | null,
"name": string,
"organization_id": string | null,
"pair_code": string,
"plugin_version": string | null,
"signing_secret_revoked_at": string | null,
"status": string,
"tags": (string)[] | null,
"unpair_reason": string | null,
"unpaired_at": string | null,
"updated_at": string,
"user_id": string
            }[]
                          SetofOptions: {
        from: "*"
        to: "sites"
        isOneToOne: false
        isSetofReturn: true
      } },
"grant_sites_client_columns":
{ Args: Record<PropertyKey, never>; Returns: undefined
                           },
"has_role":
{ Args: { "_role": Database["public"]['Enums']["app_role"],"_user_id": string }; Returns: boolean
                           },
"hook_block_disposable_email_signup":
{ Args: { "event": Json }; Returns: Json
                           },
"is_admin":
{ Args: { "_user_id": string }; Returns: boolean
                           },
"is_member_of_org":
{ Args: { "check_org_id": string }; Returns: boolean
                           },
"is_platform_admin":
{ Args: { "_user_id": string }; Returns: boolean
                           },
"is_siem_manager":
{ Args: { "_user_id": string }; Returns: boolean
                           },
"lock_domain_quota":
{ Args: { "_owner": string }; Returns: string
                           },
"manual_report_count":
{ Args: { "_user_id": string }; Returns: number
                           },
"mark_alerts_read":
{ Args: { "_event_uuids": (string)[] }; Returns: number
                           },
"mark_all_notifications_read":
{ Args: { "_user_id": string }; Returns: number
                           },
"mark_inactive_domains_by_heartbeat":
{ Args: Record<PropertyKey, never>; Returns: {
              "domain": string,"last_heartbeat": string,"site_id": string
            }[]
                           },
"reconcile_alert_groups":
{ Args: { "p_group_ids": (string)[] }; Returns: undefined
                           },
"redeem_pairing":
{ Args: { "_max_domains"?: number,"_member_ids"?: (string)[],"_mode": string,"_php_version": string,"_plugin_version": string,"_redeem_ip": string,"_redeem_user_agent": string,"_retry_window_seconds": number,"_site_id": string,"_token_hash": string,"_wordpress_version": string }; Returns: Json
                           },
"refresh_manual_reports_count":
{ Args: { "_user_id": string }; Returns: undefined
                           },
"report_quota_limit":
{ Args: { "_user_id": string }; Returns: number
                           },
"report_quota_user_ids":
{ Args: { "_user_id": string }; Returns: string[]
                           },
"request_is_privileged":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"reset_site_pairing":
{ Args: { "p_site_id": string }; Returns: {
              "id": string,"pair_code": string,"status": string
            }[]
                           },
"resolve_alerts_after_auto_block":
{ Args: { "p_alert_ids": (string)[],"p_duration": string,"p_ip": string,"p_rule_type": string,"p_site_id": string,"p_threshold": string }; Returns: Json
                           },
"restore_scheduled_alerts_for_domain":
{ Args: { "p_domain": string,"p_new_site_id": string }; Returns: number
                           },
"same_org_site":
{ Args: { "p_site_id": string }; Returns: boolean
                           },
"same_org_user":
{ Args: { "p_user_id": string }; Returns: boolean
                           },
"same_organization":
{ Args: { "user_id1": string,"user_id2": string }; Returns: boolean
                           },
"save_connection_alert":
{ Args: { "p_alert": Json,"p_checked": string,"p_kind": string,"p_reference": string,"p_site": string }; Returns: Json
                           },
"save_organization_whitelist":
{ Args: { "p_entries": Json,"p_expected_revision": number }; Returns: Json
                           },
"save_site_request_rules":
{ Args: { "p_expected_revision": number,"p_rules": Json,"p_site_id": string }; Returns: {
              "applied_at": string | null,
"applied_revision": number | null,
"revision": number,
"rules": NonNullable<Json>,
"site_id": string,
"updated_at": string
            }
                          SetofOptions: {
        from: "*"
        to: "site_request_rules"
        isOneToOne: true
        isSetofReturn: false
      } },
"schedule_alerts_deletion_for_site":
{ Args: { "p_site_id": string }; Returns: number
                           },
"session_mfa_satisfied":
{ Args: Record<PropertyKey, never>; Returns: boolean
                           },
"set_manual_alert_group_status":
{ Args: { "p_group_id": string,"p_status": string }; Returns: Json
                           },
"set_member_role":
{ Args: { "p_role": Database["public"]['Enums']["app_role"],"p_target_user_id": string }; Returns: Json
                           },
"set_user_role":
{ Args: { "_role": Database["public"]['Enums']["app_role"],"_user_id": string }; Returns: undefined
                           },
"siemwp_invoke_function":
{ Args: { "_body"?: Json,"_extra_headers"?: Json,"_function": string,"_timeout_ms"?: number,"_use_cron_secret"?: boolean }; Returns: number
                           },
"siemwp_vault_secret":
{ Args: { "_name": string }; Returns: string
                           },
"user_in_current_org":
{ Args: { "target_user_id": string }; Returns: boolean
                           },
"validate_membership_limits":
{ Args: { "_action": string,"_user_id": string }; Returns: Json
                           },
"validate_org_whitelist":
{ Args: { "p_entries": Json }; Returns: Json
                           }
          }
          Enums: {
            "app_role": "admin"|"user"|"siem_manager"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "app_role": ["admin", "user", "siem_manager"]
          }
        }
} as const
