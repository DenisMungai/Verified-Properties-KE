"use client";

import { useActionState, useRef } from "react";
import { forgotPasswordAction } from "@/app/(auth)/actions";
import { FormAlert } from "@/components/forms/FormAlert";
import { useFocusFirstError } from "@/components/forms/useFocusFirstError";
import { Button, Field, Input } from "@/components/ui";
import { INITIAL_ACTION_STATE } from "@/lib/action-state";

/** One email field for the password-reset request. The response is always generic. */
export function EmailOnlyForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, INITIAL_ACTION_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstError(formRef, state);

  return (
    <form ref={formRef} action={action} noValidate className="flex flex-col gap-3 sm:gap-5">
      <FormAlert state={state} />
      <Field id="forgot-password-email" label="Email address" error={state.fieldErrors?.email} required>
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
      <Button type="submit" size="lg" loading={pending} className="w-full">
        Send reset link
      </Button>
    </form>
  );
}
