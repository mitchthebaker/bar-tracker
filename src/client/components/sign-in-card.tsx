import type { FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Messages } from "./messages";

interface Props {
  title: string;
  description: string;
  error: string | null;
  busy: boolean;
  submitLabel: string;
  onSubmit: () => void;
  children: ReactNode;
}

export function SignInCard({ title, description, error, busy, submitLabel, onSubmit, children }: Props) {
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <h1 className="text-2xl font-bold">{title}</h1>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={submit}>
            <Messages error={error} notice={null} />
            {children}
            <Button type="submit" size="lg" disabled={busy}>
              {submitLabel}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

export function Loading() {
  return <p className="p-8 text-center text-muted-foreground">Loading…</p>;
}
