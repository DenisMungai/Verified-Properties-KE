"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { googleSignInAction, signInAction } from "@/app/(auth)/actions";
import { AuthDivider } from "@/components/auth/AuthDivider";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { FormAlert } from "@/components/forms/FormAlert";
import { PasswordInput } from "@/components/forms/PasswordInput";
import { useFocusFirstError } from "@/components/forms/useFocusFirstError";
import { Button, Field, Input } from "@/components/ui";
import { INITIAL_ACTION_STATE } from "@/lib/action-state";

export function SignInForm({
  next,
  notice,
  googleError,
  googleEnabled = false,
}: {
  next?: string;
  notice?: string;
  /** A Google sign-in that came back with an error (prompt google-sign-in). */
  googleError?: string;
  googleEnabled?: boolean;
}) {
  const [state, action, pending] = useActionState(signInAction, INITIAL_ACTION_STATE);
  const [googleState, googleAction, googlePending] = useActionState(googleSignInAction, INITIAL_ACTION_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstError(formRef, state);
  const signUpHref = next ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up";
  const answered = Boolean(state.formError || googleState.formError);

  return (
    <form ref={formRef} action={action} noValidate className="flex flex-col gap-3 sm:gap-5">
      {notice && !answered && !googleError && <FormAlert state={{ message: notice }} />}
      {googleError && !answered && <FormAlert state={{ formError: googleError }} />}
      <FormAlert state={state} />
      <FormAlert state={googleState} />
      {next && <input type="hidden" name="next" value={next} />}
      <Field id="email" label="Email address" error={state.fieldErrors?.email} required>
        {(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            defaultValue={state.values?.email}
          />
        )}
      </Field>
      <Field id="password" label="Password" error={state.fieldErrors?.password} required>
        {(control) => (
          <PasswordInput {...control} name="password" autoComplete="current-password" placeholder="Enter your password" />
        )}
      </Field>
      <Link
        href="/forgot-password"
        className="-my-2 inline-flex min-h-control items-center self-end rounded-sm text-small font-medium text-emerald-700 underline-offset-4 hover:underline"
      >
        Forgot password?
      </Link>
      <Button type="submit" size="lg" loading={pending} className="w-full">
        Sign in
      </Button>
      {googleEnabled && (
        <>
          {/* Phones skip the "or" line so the whole page fits without scrolling. */}
          <AuthDivider className="hidden sm:flex" />
          <div className="flex flex-col gap-2">
            <GoogleButton formAction={googleAction} loading={googlePending} />
            <p className="text-micro text-slate-600">
              By continuing with Google you agree to our{" "}
              <Link href="/terms" className="font-medium text-emerald-700 underline underline-offset-4 hover:no-underline">
                Terms
              </Link>{" "}
              and confirm you&apos;ve read our{" "}
              <Link href="/privacy" className="font-medium text-emerald-700 underline underline-offset-4 hover:no-underline">
                Privacy notice
              </Link>
              .
            </p>
          </div>
        </>
      )}
      <p className="text-body text-ink">
        New here?{" "}
        <Link href={signUpHref} className="font-medium text-emerald-700 underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </form>
  );
}
