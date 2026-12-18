import { useForm, usePage } from "@inertiajs/react";
import type { SharedProps } from "@/lib/types";
import { AuthLayout } from "@/layouts/AuthLayout";
import { Flash } from "@/components/flash";
import { Field } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function ForgotPassword() {
  const { flash } = usePage<SharedProps>().props;
  const form = useForm({ email: "" });
  return (
    <AuthLayout title="Forgot your password?" description="Enter your email and we'll send a link to choose a new one.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.post("/forgot-password");
        }}
      >
        <Flash status={flash?.status} />
        <Field label="Email" htmlFor="email" error={form.errors.email}>
          <Input
            id="email"
            type="email"
            required
            autoFocus
            autoComplete="username"
            value={form.data.email}
            onChange={(e) => form.setData("email", e.target.value)}
          />
        </Field>
        <Button type="submit" className="w-full" disabled={form.processing}>
          Send reset link
        </Button>
        <a href="/login" className="text-center text-sm text-primary hover:underline">
          Back to sign in
        </a>
      </form>
    </AuthLayout>
  );
}
