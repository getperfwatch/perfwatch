import { useForm } from "@inertiajs/react";
import { AuthLayout } from "@/layouts/AuthLayout";
import { Field } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function ResetPassword({
  token,
  email,
  canResend,
}: {
  token: string;
  email: string;
  canResend: boolean;
}) {
  const form = useForm({ token, email, password: "", password_confirmation: "" });
  const set = (k: "password" | "password_confirmation") => (e: { target: { value: string } }) =>
    form.setData(k, e.target.value);
  return (
    <AuthLayout title="Choose a new password" description="Signing in with a password needs at least 10 characters.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.post("/reset-password", { onFinish: () => form.reset("password", "password_confirmation") });
        }}
      >
        <Field label="Email" htmlFor="email" error={form.errors.email}>
          <Input
            id="email"
            type="email"
            required
            autoComplete="username"
            value={form.data.email}
            onChange={(e) => form.setData("email", e.target.value)}
          />
        </Field>
        <Field label="New password" htmlFor="password" error={form.errors.password}>
          <Input
            id="password"
            type="password"
            required
            minLength={10}
            autoFocus
            autoComplete="new-password"
            value={form.data.password}
            onChange={set("password")}
          />
        </Field>
        <Field label="Confirm new password" htmlFor="password_confirmation" error={form.errors.password_confirmation}>
          <Input
            id="password_confirmation"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={form.data.password_confirmation}
            onChange={set("password_confirmation")}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={form.processing}>
          Change password
        </Button>
        {canResend && (
          <a href="/forgot-password" className="text-center text-sm text-primary hover:underline">
            Send me a new link
          </a>
        )}
      </form>
    </AuthLayout>
  );
}
