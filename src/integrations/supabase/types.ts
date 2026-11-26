export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "14.18";
  };
  public: {
    Tables: {
      categories: {
        Row: {
          created_at: string;
          id: string;
          is_system: boolean;
          name: string;
          type: string;
          user_id: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_system?: boolean;
          name: string;
          type: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_system?: boolean;
          name?: string;
          type?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      credit_installments: {
        Row: {
          created_at: string;
          due_date: string;
          id: string;
          installment_amount: number;
          installment_number: number;
          interest_amount: number;
          paid_at: string | null;
          principal_amount: number;
          simulation_id: string;
          status: string;
          transaction_id: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          due_date: string;
          id?: string;
          installment_amount: number;
          installment_number: number;
          interest_amount?: number;
          paid_at?: string | null;
          principal_amount?: number;
          simulation_id: string;
          status?: string;
          transaction_id?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          due_date?: string;
          id?: string;
          installment_amount?: number;
          installment_number?: number;
          interest_amount?: number;
          paid_at?: string | null;
          principal_amount?: number;
          simulation_id?: string;
          status?: string;
          transaction_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "credit_installments_simulation_id_fkey";
            columns: ["simulation_id"];
            isOneToOne: false;
            referencedRelation: "credit_simulations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "credit_installments_transaction_id_fkey";
            columns: ["transaction_id"];
            isOneToOne: false;
            referencedRelation: "transactions";
            referencedColumns: ["id"];
          },
        ];
      };
      credit_rate_periods: {
        Row: {
          annual_rate: number;
          created_at: string;
          duration_months: number;
          id: string;
          period_order: number;
          period_type: string;
          simulation_id: string;
          user_id: string;
        };
        Insert: {
          annual_rate: number;
          created_at?: string;
          duration_months: number;
          id?: string;
          period_order: number;
          period_type: string;
          simulation_id: string;
          user_id: string;
        };
        Update: {
          annual_rate?: number;
          created_at?: string;
          duration_months?: number;
          id?: string;
          period_order?: number;
          period_type?: string;
          simulation_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "credit_rate_periods_simulation_id_fkey";
            columns: ["simulation_id"];
            isOneToOne: false;
            referencedRelation: "credit_simulations";
            referencedColumns: ["id"];
          },
        ];
      };
      credit_simulations: {
        Row: {
          asset_price: number;
          calculation_method: string;
          created_at: string;
          credit_type: string;
          down_payment: number;
          id: string;
          name: string;
          principal_amount: number;
          start_date: string;
          tenor_months: number;
          user_id: string;
        };
        Insert: {
          asset_price: number;
          calculation_method: string;
          created_at?: string;
          credit_type: string;
          down_payment?: number;
          id?: string;
          name: string;
          principal_amount: number;
          start_date: string;
          tenor_months: number;
          user_id: string;
        };
        Update: {
          asset_price?: number;
          calculation_method?: string;
          created_at?: string;
          credit_type?: string;
          down_payment?: number;
          id?: string;
          name?: string;
          principal_amount?: number;
          start_date?: string;
          tenor_months?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          full_name: string | null;
          id: string;
          is_active: boolean;
          role: string;
        };
        Insert: {
          created_at?: string;
          full_name?: string | null;
          id: string;
          is_active?: boolean;
          role?: string;
        };
        Update: {
          created_at?: string;
          full_name?: string | null;
          id?: string;
          is_active?: boolean;
          role?: string;
        };
        Relationships: [];
      };
      savings_goals: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          status: string;
          target_amount: number;
          target_date: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          status?: string;
          target_amount: number;
          target_date?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          status?: string;
          target_amount?: number;
          target_date?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      transactions: {
        Row: {
          amount: number;
          category_id: string | null;
          created_at: string;
          description: string | null;
          id: string;
          payment_method: string | null;
          receipt_mime_type: string | null;
          receipt_path: string | null;
          receipt_size: number | null;
          receipt_uploaded_at: string | null;
          transaction_date: string;
          type: string;
          user_id: string;
        };
        Insert: {
          amount: number;
          category_id?: string | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          payment_method?: string | null;
          receipt_mime_type?: string | null;
          receipt_path?: string | null;
          receipt_size?: number | null;
          receipt_uploaded_at?: string | null;
          transaction_date?: string;
          type: string;
          user_id: string;
        };
        Update: {
          amount?: number;
          category_id?: string | null;
          created_at?: string;
          description?: string | null;
          id?: string;
          payment_method?: string | null;
          receipt_mime_type?: string | null;
          receipt_path?: string | null;
          receipt_size?: number | null;
          receipt_uploaded_at?: string | null;
          transaction_date?: string;
          type?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      debts: {
        Row: {
          counterparty_name: string;
          counterparty_phone: string | null;
          created_at: string;
          description: string | null;
          due_date: string | null;
          id: string;
          kind: string;
          paid_amount: number;
          status: string;
          total_amount: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          counterparty_name: string;
          counterparty_phone?: string | null;
          created_at?: string;
          description?: string | null;
          due_date?: string | null;
          id?: string;
          kind: string;
          paid_amount?: number;
          status?: string;
          total_amount: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          counterparty_name?: string;
          counterparty_phone?: string | null;
          created_at?: string;
          description?: string | null;
          due_date?: string | null;
          id?: string;
          kind?: string;
          paid_amount?: number;
          status?: string;
          total_amount?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      debt_payments: {
        Row: {
          amount: number;
          created_at: string;
          debt_id: string;
          id: string;
          note: string | null;
          payment_date: string;
          transaction_id: string | null;
          user_id: string;
        };
        Insert: {
          amount: number;
          created_at?: string;
          debt_id: string;
          id?: string;
          note?: string | null;
          payment_date?: string;
          transaction_id?: string | null;
          user_id: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          debt_id?: string;
          id?: string;
          note?: string | null;
          payment_date?: string;
          transaction_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "debt_payments_debt_id_fkey";
            columns: ["debt_id"];
            isOneToOne: false;
            referencedRelation: "debts";
            referencedColumns: ["id"];
          },
        ];
      };
      opening_balances: {
        Row: {
          user_id: string;
          amount: number;
          effective_date: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          amount: number;
          effective_date: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          amount?: number;
          effective_date?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      create_credit_simulation: {
        Args: {
          p_name: string;
          p_credit_type: string;
          p_asset_price: number;
          p_down_payment: number;
          p_principal_amount: number;
          p_tenor_months: number;
          p_calculation_method: string;
          p_start_date: string;
          p_periods: Json;
          p_installments: Json;
        };
        Returns: string;
      };
      create_transaction: {
        Args: {
          p_type: string;
          p_amount: number;
          p_transaction_date: string;
          p_category_id?: string | null;
          p_description?: string | null;
          p_payment_method?: string | null;
          p_receipt_path?: string | null;
          p_receipt_mime_type?: string | null;
          p_receipt_size?: number | null;
          p_receipt_uploaded_at?: string | null;
        };
        Returns: string;
      };
      delete_credit_simulation: {
        Args: {
          p_simulation_id: string;
        };
        Returns: undefined;
      };
      delete_transaction: {
        Args: {
          p_transaction_id: string;
        };
        Returns: string;
      };
      pay_credit_installment: {
        Args: {
          p_installment_id: string;
          p_payment_date?: string;
          p_payment_method?: string;
        };
        Returns: string;
      };
      record_debt_payment: {
        Args: {
          p_debt_id: string;
          p_amount: number;
          p_payment_date?: string;
          p_note?: string | null;
          p_sync_transaction?: boolean;
        };
        Returns: string;
      };
      update_credit_simulation: {
        Args: {
          p_simulation_id: string;
          p_name: string;
          p_credit_type: string;
          p_asset_price?: number;
          p_down_payment?: number;
          p_principal_amount?: number;
          p_tenor_months?: number;
          p_calculation_method?: string;
          p_start_date?: string;
          p_periods?: Json | null;
          p_installments?: Json | null;
        };
        Returns: string;
      };
      update_transaction: {
        Args: {
          p_transaction_id: string;
          p_type: string;
          p_amount: number;
          p_transaction_date: string;
          p_category_id?: string | null;
          p_description?: string | null;
          p_payment_method?: string | null;
        };
        Returns: string;
      };
      update_transaction_receipt: {
        Args: {
          p_transaction_id: string;
          p_receipt_path?: string | null;
          p_receipt_mime_type?: string | null;
          p_receipt_size?: number | null;
          p_receipt_uploaded_at?: string | null;
        };
        Returns: string;
      };
      upsert_opening_balance: {
        Args: {
          p_amount: number;
          p_effective_date: string;
        };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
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
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends { Insert: infer I }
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
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends { Update: infer U }
      ? U
      : never
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
