import { useForm } from "@inertiajs/react";
import { AuthLayout } from "@/layouts/AuthLayout";
import { useBrandName } from "@/components/brand";
import { Field } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default function Setup({ token = "", locked = false }: { token?: string; locked?: boolean }) {
  const form = useForm({ name: "", email: "", password: "", password_confirmation: "", token });
  const brandName = useBrandName();
  const set = (k: keyof typeof form.data) => (e: { target: { value: string } }) => form.setData(k, e.target.value);
  if (locked) {
    return (
      <AuthLayout
        title={`Welcome to ${brandName}`}
        description="The first admin account is created from the setup link."
      >
        <div className="grid gap-3 text-sm">
          <p>
            So that nobody else can claim this server, creating the first account needs the link the setup script
            printed. It ends in <code>/setup?token=…</code>.
          </p>
          <p>To print it again, run this on the server, in the PerfWatch folder:</p>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs" tabIndex={0}>
            docker compose exec app php artisan perf:setup-link
          </pre>
          <p>Or create the admin there and sign in with the password it prints:</p>
          <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs" tabIndex={0}>
            docker compose exec app php artisan perf:user you@example.com --admin
          </pre>
        </div>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout
      title={`Welcome to ${brandName}`}
      description="Create the first admin account. You can add your team from the Users page afterwards."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.post("/setup", { onFinish: () => form.reset("password", "password_confirmation") });
        }}
      >
        <Field label="Your name" htmlFor="name" error={form.errors.name}>
          <Input id="name" required maxLength={100} autoFocus value={form.data.name} onChange={set("name")} />
        </Field>
        <Field label="Email" htmlFor="email" error={form.errors.email}>
          <Input
            id="email"
            type="email"
            required
            autoComplete="username"
            value={form.data.email}
            onChange={set("email")}
          />
        </Field>
        <Field label="Password" htmlFor="password" hint="At least 10 characters." error={form.errors.password}>
          <Input
            id="password"
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={form.data.password}
            onChange={set("password")}
          />
        </Field>
        <Field label="Confirm password" htmlFor="password_confirmation" error={form.errors.password_confirmation}>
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
        {form.errors.token && (
          <p role="alert" className="text-sm text-destructive">
            {form.errors.token}
          </p>
        )}
        <Button type="submit" className="w-full" disabled={form.processing}>
          Create admin account
        </Button>
      </form>
    </AuthLayout>
  );
}
