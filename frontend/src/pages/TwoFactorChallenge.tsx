import { useState } from "react";
import { useForm } from "@inertiajs/react";
import { AuthLayout } from "@/layouts/AuthLayout";
import { Field } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function TwoFactorChallenge() {
  const form = useForm({ code: "" });
  const [recovery, setRecovery] = useState(false);
  return (
    <AuthLayout
      title="Two-factor code"
      description={
        recovery
          ? "Enter one of your recovery codes. Each works once."
          : "Enter the 6-digit code from your authenticator app."
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.post("/two-factor", { onFinish: () => form.reset("code") });
        }}
      >
        <Field label={recovery ? "Recovery code" : "Code"} htmlFor="code" error={form.errors.code}>
          <Input
            id="code"
            required
            autoFocus
            autoComplete="one-time-code"
            inputMode={recovery ? "text" : "numeric"}
            maxLength={recovery ? 20 : 7}
            value={form.data.code}
            onChange={(e) => form.setData("code", e.target.value)}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={form.processing}>
          Sign in
        </Button>
        <button
          type="button"
          className="text-center text-sm text-primary hover:underline"
          onClick={() => {
            setRecovery(!recovery);
            form.reset("code");
            form.clearErrors();
          }}
        >
          {recovery ? "Use an authenticator code" : "Use a recovery code"}
        </button>
        <a href="/login" className="text-center text-sm text-muted-foreground hover:underline">
          Back to sign in
        </a>
      </form>
    </AuthLayout>
  );
}
