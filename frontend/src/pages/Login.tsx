import { useForm, usePage } from "@inertiajs/react";
import type { SharedProps } from "@/lib/types";
import { AuthLayout } from "@/layouts/AuthLayout";
import { useBrandName } from "@/components/brand";
import { ErrorBox, Flash } from "@/components/flash";
import { CheckField, Field, Hint } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = { providers: { label: string; href: string }[]; canReset: boolean };

export default function Login({ providers, canReset }: Props) {
  // Page errors, not just the form's: a failed SSO sign-in lands here with one too.
  const { errors, flash } = usePage<SharedProps>().props;
  const form = useForm({ email: "", password: "", remember: true });
  const brandName = useBrandName();
  return (
    <AuthLayout title="Sign in" description="Real-user, lab and CrUX performance for your sites.">
      <div className="grid gap-5">
        {providers.length > 0 && (
          <>
            <div className="grid gap-2">
              {providers.map((p) => (
                // SSO goes through the provider's own pages, so a full page load.
                <Button key={p.href} variant="outline" className="w-full" asChild>
                  <a href={p.href}>Continue with {p.label}</a>
                </Button>
              ))}
            </div>
            <div className="relative text-center text-xs text-muted-foreground after:absolute after:inset-x-0 after:top-1/2 after:border-t">
              <span className="relative z-10 bg-card px-2">or use your email</span>
            </div>
          </>
        )}
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            form.post("/login", { onFinish: () => form.reset("password") });
          }}
        >
          <Flash status={flash?.status} />
          <ErrorBox errors={[errors.email, errors.password]} />
          <Field label="Email" htmlFor="email">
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
          <Field
            label={
              <span className="flex w-full items-center justify-between gap-2">
                Password
                {canReset && (
                  <a href="/forgot-password" className="text-xs font-normal text-primary hover:underline" tabIndex={-1}>
                    Forgot password?
                  </a>
                )}
              </span>
            }
            htmlFor="password"
          >
            <Input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={form.data.password}
              onChange={(e) => form.setData("password", e.target.value)}
            />
          </Field>
          <CheckField id="remember" checked={form.data.remember} onChange={(v) => form.setData("remember", v)}>
            Keep me signed in
          </CheckField>
          <Button type="submit" className="w-full" disabled={form.processing}>
            Sign in
          </Button>
        </form>
        <Hint className="text-center">No account? Ask a {brandName} admin to add you.</Hint>
      </div>
    </AuthLayout>
  );
}
