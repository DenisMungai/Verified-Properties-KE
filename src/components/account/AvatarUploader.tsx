"use client";

import { useRef, useState, useTransition, type ChangeEvent } from "react";
import {
  finalizeAvatarUploadAction,
  removeAvatarAction,
  requestAvatarUploadAction,
} from "@/app/account/profile/avatar-actions";
import { finalizeLogoUploadAction, removeLogoAction, requestLogoUploadAction } from "@/app/account/agency/logo-actions";
import { FormAlert } from "@/components/forms/FormAlert";
import { Avatar, Button } from "@/components/ui";
import type { ActionState } from "@/lib/action-state";
import { EncodeError, encodeAvatar } from "@/lib/storage/encode-image";
import { IMAGE_MIME_TYPES, MAX_UPLOAD_BYTES, MIN_AVATAR_SIDE, REJECT_MESSAGES, isImageMime } from "@/lib/storage/limits";
import { putVariants } from "@/lib/storage/put-file";

type Step = "idle" | "preparing" | "uploading" | "processing" | "removing";

const STEP_TEXT: Record<Exclude<Step, "idle">, string> = {
  preparing: "Preparing…",
  uploading: "Uploading…",
  processing: "Processing…",
  removing: "Removing…",
};

const KINDS = {
  avatar: {
    request: requestAvatarUploadAction,
    finalize: finalizeAvatarUploadAction,
    remove: removeAvatarAction,
    heading: "Profile photo",
    shownOn: "Shown on your listings.",
    noun: "photo",
  },
  // Agency logo (prompt S23 decision 9): same pipeline, admin-only actions.
  logo: {
    request: requestLogoUploadAction,
    finalize: finalizeLogoUploadAction,
    remove: removeLogoAction,
    heading: "Agency logo",
    shownOn: "Shown on the agency's listings and page.",
    noun: "logo",
  },
} as const;

/**
 * "Profile photo" panel on Listing profile (prompt lister-avatars), and the agency logo panel.
 * Pre-checks type and size for a quick message, crops and encodes the square WebP variants in the
 * browser (prompt `free-tier-hosting`), then uploads them straight to storage; the server validates
 * every stored object before the row points at it.
 */
export function AvatarUploader({ name, avatarUrl, kind = "avatar" }: { name: string; avatarUrl: string | null; kind?: keyof typeof KINDS }) {
  const config = KINDS[kind];
  const [step, setStep] = useState<Step>("idle");
  const [notice, setNotice] = useState<ActionState>({});
  const [, startTransition] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const busy = step !== "idle";

  const fail = (error: string) => {
    setNotice({ formError: error });
    setStep("idle");
  };

  async function upload(file: File) {
    if (!isImageMime(file.type)) return fail(REJECT_MESSAGES.type);
    if (file.size > MAX_UPLOAD_BYTES) return fail(REJECT_MESSAGES.size);
    setNotice({});
    setStep("preparing");

    let variants;
    try {
      variants = await encodeAvatar(file);
    } catch (error) {
      return fail(error instanceof EncodeError ? error.userMessage : REJECT_MESSAGES.unreadable);
    }

    setStep("uploading");
    const request = await config.request({ variants: variants.map((variant) => ({ width: variant.size, size: variant.blob.size })) });
    if (!request.ok) return fail(request.error);
    const uploads = request.uploads.map((upload) => ({
      url: upload.url,
      blob: variants.find((variant) => variant.size === upload.width)?.blob,
    }));
    if (uploads.some((upload) => !upload.blob)) return fail(REJECT_MESSAGES.incomplete);
    if (!(await putVariants(uploads as { url: string; blob: Blob }[], () => undefined))) {
      return fail("The upload didn't finish. Please try again.");
    }
    setStep("processing");
    const result = await config.finalize({ baseKey: request.baseKey });
    if (!result.ok) return fail(result.error);
    setNotice({ ok: true, message: result.message });
    setStep("idle");
  }

  function onPick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) startTransition(() => upload(file));
  }

  function onRemove() {
    setNotice({});
    setStep("removing");
    startTransition(async () => {
      const result = await config.remove();
      if (!result.ok) return fail(result.error);
      setNotice({ ok: true, message: result.message });
      setStep("idle");
    });
  }

  return (
    <section aria-labelledby="avatar-heading" className="flex max-w-2xl flex-col gap-4 rounded-lg border border-line bg-white p-5">
      <FormAlert state={notice} />
      <div className="flex items-center gap-5">
        <Avatar name={name} baseUrl={avatarUrl} size="xl" />
        <div className="flex min-w-0 flex-col gap-2">
          <div>
            <h2 id="avatar-heading" className="text-small font-semibold text-ink">
              {config.heading}
            </h2>
            <p className="text-micro text-slate-600">
              JPEG, PNG or WebP · up to 8 MB · at least {MIN_AVATAR_SIDE} × {MIN_AVATAR_SIDE}. {config.shownOn}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={input}
              type="file"
              accept={IMAGE_MIME_TYPES.join(",")}
              onChange={onPick}
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
            />
            <Button type="button" variant="secondary" loading={step === "preparing" || step === "uploading" || step === "processing"} disabled={busy} onClick={() => input.current?.click()}>
              {avatarUrl ? `Change ${config.noun}` : `Upload ${config.noun}`}
            </Button>
            {avatarUrl && (
              <Button type="button" variant="quiet" loading={step === "removing"} disabled={busy} onClick={onRemove}>
                Remove
              </Button>
            )}
            <span role="status" className="text-micro text-slate-600">
              {busy ? STEP_TEXT[step] : ""}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
