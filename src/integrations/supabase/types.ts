export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      domains: {
        Row: {
          created_at: string;
          id: string;
          last_checked_at: string | null;
          name: string;
          token: string;
          user_id: string;
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          last_checked_at?: string | null;
          name: string;
          token?: string;
          user_id: string;
          verified_at?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          last_checked_at?: string | null;
          name?: string;
          token?: string;
          user_id?: string;
          verified_at?: string | null;
        };
        Relationships: [];
      };
      maintenance: {
        Row: {
          last_run: string | null;
          only_row: boolean;
        };
        ComputedFields: never;
        Insert: {
          last_run?: string | null;
          only_row?: boolean;
        };
        Update: {
          last_run?: string | null;
          only_row?: boolean;
        };
        Relationships: [];
      };
      scans: {
        Row: {
          active_subdomains: number | null;
          anomalies: number | null;
          attempts: number;
          cloud_assets: number | null;
          completed_at: string | null;
          created_at: string;
          error_message: string | null;
          id: string;
          is_partial: boolean;
          lease_expires_at: string | null;
          lease_token: string | null;
          not_before: string;
          progress: number;
          scan_options: Json | null;
          stage: string | null;
          started_at: string | null;
          status: Database["public"]["Enums"]["scan_status"];
          takeover_vulnerable: number | null;
          target_domain: string;
          total_subdomains: number | null;
          updated_at: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          active_subdomains?: number | null;
          anomalies?: number | null;
          attempts?: number;
          cloud_assets?: number | null;
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          is_partial?: boolean;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          not_before?: string;
          progress?: number;
          scan_options?: Json | null;
          stage?: string | null;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["scan_status"];
          takeover_vulnerable?: number | null;
          target_domain: string;
          total_subdomains?: number | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          active_subdomains?: number | null;
          anomalies?: number | null;
          attempts?: number;
          cloud_assets?: number | null;
          completed_at?: string | null;
          created_at?: string;
          error_message?: string | null;
          id?: string;
          is_partial?: boolean;
          lease_expires_at?: string | null;
          lease_token?: string | null;
          not_before?: string;
          progress?: number;
          scan_options?: Json | null;
          stage?: string | null;
          started_at?: string | null;
          status?: Database["public"]["Enums"]["scan_status"];
          takeover_vulnerable?: number | null;
          target_domain?: string;
          total_subdomains?: number | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      subdomains: {
        Row: {
          anomaly_reason: string | null;
          cloud_provider: string | null;
          cname_record: string | null;
          created_at: string;
          dns_records: Json | null;
          first_seen: string | null;
          http_status: number | null;
          https_status: number | null;
          id: string;
          ip_addresses: string[] | null;
          is_anomaly: boolean | null;
          last_seen: string | null;
          name: string;
          ports: Json | null;
          risk_score: number | null;
          scan_id: string;
          server: string | null;
          status: Database["public"]["Enums"]["subdomain_status"];
          takeover_evidence: string | null;
          takeover_type: string | null;
          takeover_vulnerable: boolean | null;
          technologies: string[] | null;
          wayback_urls: string[] | null;
        };
        ComputedFields: never;
        Insert: {
          anomaly_reason?: string | null;
          cloud_provider?: string | null;
          cname_record?: string | null;
          created_at?: string;
          dns_records?: Json | null;
          first_seen?: string | null;
          http_status?: number | null;
          https_status?: number | null;
          id?: string;
          ip_addresses?: string[] | null;
          is_anomaly?: boolean | null;
          last_seen?: string | null;
          name: string;
          ports?: Json | null;
          risk_score?: number | null;
          scan_id: string;
          server?: string | null;
          status?: Database["public"]["Enums"]["subdomain_status"];
          takeover_evidence?: string | null;
          takeover_type?: string | null;
          takeover_vulnerable?: boolean | null;
          technologies?: string[] | null;
          wayback_urls?: string[] | null;
        };
        Update: {
          anomaly_reason?: string | null;
          cloud_provider?: string | null;
          cname_record?: string | null;
          created_at?: string;
          dns_records?: Json | null;
          first_seen?: string | null;
          http_status?: number | null;
          https_status?: number | null;
          id?: string;
          ip_addresses?: string[] | null;
          is_anomaly?: boolean | null;
          last_seen?: string | null;
          name?: string;
          ports?: Json | null;
          risk_score?: number | null;
          scan_id?: string;
          server?: string | null;
          status?: Database["public"]["Enums"]["subdomain_status"];
          takeover_evidence?: string | null;
          takeover_type?: string | null;
          takeover_vulnerable?: boolean | null;
          technologies?: string[] | null;
          wayback_urls?: string[] | null;
        };
        Relationships: [
          {
            foreignKeyName: "subdomains_scan_id_fkey";
            columns: ["scan_id"];
            isOneToOne: false;
            referencedRelation: "scans";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_events: {
        Row: {
          created_at: string;
          domain: string | null;
          id: number;
          kind: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          domain?: string | null;
          id?: never;
          kind: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          domain?: string | null;
          id?: never;
          kind?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      user_settings: {
        Row: {
          retention_days: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          retention_days?: number;
          user_id: string;
        };
        Update: {
          retention_days?: number;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      add_domain: {
        Args: { p_name: string; p_user_id: string };
        Returns: {
          created_at: string;
          id: string;
          last_checked_at: string | null;
          name: string;
          token: string;
          user_id: string;
          verified_at: string | null;
        };
        SetofOptions: {
          from: "*";
          to: "domains";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      cancel_scan: { Args: { p_scan_id: string }; Returns: boolean };
      claim_next_scan: {
        Args: { p_lease_seconds?: number; p_max_running?: number };
        Returns: {
          domain_id: string;
          domain_token: string;
          lease_token: string;
          scan_id: string;
          scan_options: Json;
          target_domain: string;
        }[];
      };
      complete_scan: {
        Args: {
          p_findings: Json;
          p_lease_token: string;
          p_notes: string;
          p_partial: boolean;
          p_scan_id: string;
        };
        Returns: boolean;
      };
      consume_quota: {
        Args: { p_kind: string; p_limit: number; p_user_id: string; p_window: string };
        Returns: boolean;
      };
      fail_scan: {
        Args: { p_lease_token: string; p_message: string; p_retry: boolean; p_scan_id: string };
        Returns: boolean;
      };
      health_report: { Args: Record<PropertyKey, never>; Returns: Json };
      release_expired_scans: { Args: Record<PropertyKey, never>; Returns: number };
      renew_scan: {
        Args: {
          p_lease_seconds?: number;
          p_lease_token: string;
          p_progress: number;
          p_scan_id: string;
          p_stage: string;
        };
        Returns: boolean;
      };
      request_scan: { Args: { p_domain: string; p_options?: Json }; Returns: string };
      run_maintenance: { Args: Record<PropertyKey, never>; Returns: Json };
    };
    Enums: {
      scan_status: "pending" | "running" | "completed" | "failed";
      subdomain_status: "active" | "inactive" | "unknown";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      scan_status: ["pending", "running", "completed", "failed"],
      subdomain_status: ["active", "inactive", "unknown"],
    },
  },
} as const;
