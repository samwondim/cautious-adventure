'use client';

import { Loader2 } from 'lucide-react';
import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { loginAction, type LoginState } from './actions';

export function LoginForm({ next }: { next: string | null }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="username">Name</Label>
        <Input id="username" name="username" autoComplete="username" autoCapitalize="none" maxLength={100} defaultValue={state.username} required aria-invalid={state.error ? true : undefined} aria-describedby={state.error ? 'login-error' : undefined} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="pin">PIN</Label>
        <Input id="pin" name="pin" type="password" inputMode="numeric" autoComplete="current-password" maxLength={200} required aria-invalid={state.error ? true : undefined} aria-describedby={state.error ? 'login-error' : undefined} />
      </div>
      {state.message && (
        <p id="login-error" role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
          {state.message}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending} aria-busy={pending}>
        {pending && <Loader2 aria-hidden className="animate-spin" />}
        Sign in
      </Button>
    </form>
  );
}
