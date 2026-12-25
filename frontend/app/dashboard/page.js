"use client";
import { UploadCloud } from "lucide-react";
import { AiMessage, UserBubble } from "../../components/chat";
import { Clio } from "../../components/ui/clio";
import { FileProgress } from "../../components/ui/file-upload";
import { Notice } from "../../components/ui/notice";
import { useDashboard } from "../../lib/dashboard";

/** New chat. Once the upload is saved, the layout moves on to that invoice's own page. */
export default function NewChatPage() {
  const { upload, openPicker } = useDashboard();
  return (
    <>
      {!upload && (
        <div className="mx-auto my-auto flex w-full max-w-md flex-col items-center px-6 py-8 text-center">
          <Clio size={128} />
          <h2 className="mt-5 text-[22px] font-bold tracking-tight text-content">
            Upload an invoice to get started
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            I&apos;ll extract and score it. An admin makes the final decision.
          </p>
          <button
            type="button"
            onClick={openPicker}
            className="group mt-6 inline-flex items-center gap-2.5 rounded-2xl bg-surface px-4 py-2.5 text-sm text-muted transition-colors hover:bg-raised hover:text-content"
          >
            <UploadCloud className="size-4 text-accent transition-transform duration-200 group-hover:-translate-y-0.5" aria-hidden />
            <span>
              Drop a file here or <span className="font-semibold text-accent group-hover:underline">browse</span> · PDF, PNG, or JPG
            </span>
          </button>
        </div>
      )}
      {upload && <UserBubble filename={upload.filename} />}
      {upload && (
        <AiMessage key={upload.error ? "error" : "progress"} auditing={!!upload.invoiceId && !upload.error}>
          {upload.error
            ? <Notice className="max-w-lg rounded-2xl">{upload.error}</Notice>
            : <FileProgress name={upload.filename} progress={upload.progress} auditing={!!upload.invoiceId} />}
        </AiMessage>
      )}
    </>
  );
}
