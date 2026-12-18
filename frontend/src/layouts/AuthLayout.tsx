import type { ReactNode } from "react";
import { Head } from "@inertiajs/react";
import { BrandMark, useBrandName } from "@/components/brand";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ThemeToggle } from "@/layouts/AppShell";

/** Centered card for signing in and first-run setup. */
export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  const brandName = useBrandName();
  return (
    <div className="flex min-h-svh flex-col bg-muted/40">
      <Head title={title} />
      <div className="flex justify-end p-3">
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-start justify-center px-4 pt-[8vh] pb-12">
        <div className="grid w-full max-w-sm gap-6">
          <div className="flex items-center justify-center gap-2 font-semibold">
            <BrandMark />
            {brandName}
          </div>
          <Card>
            <CardHeader className="text-center">
              <CardTitle className="text-xl">{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </CardHeader>
            <CardContent>{children}</CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
