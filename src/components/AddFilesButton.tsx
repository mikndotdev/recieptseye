import { invoke } from "@tauri-apps/api/core";
import { FileUp } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

const isPdf = (file: File) =>
  file.type === "application/pdf" || /\.pdf$/i.test(file.name);

async function addFile(file: File, workspace: number) {
  let photo = await file.arrayBuffer();
  if (isPdf(file)) {
    // Only loaded when needed, because it's large.
    const { pdfToPhoto } = await import("../pdf");
    photo = await (await pdfToPhoto(photo)).arrayBuffer();
  }
  await invoke("add_photo", new Uint8Array(photo), {
    headers: { workspace: String(workspace) },
  });
}

/** Adds photos and PDFs from this computer, each as a receipt. */
export function AddFilesButton({ workspace }: { workspace: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);

  async function add(files: File[]) {
    setAdding(true);
    let added = 0;
    for (const file of files) {
      try {
        await addFile(file, workspace);
        added++;
      } catch (error) {
        toast.error(`Couldn't add ${file.name}`, {
          description: error instanceof Error ? error.message : String(error),
        });
      }
    }
    setAdding(false);
    if (added > 0)
      toast.success(added === 1 ? "Receipt added" : `${added} receipts added`);
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".jpg,.jpeg,.png,.webp,.heic,.heif,.pdf"
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          // Otherwise choosing the same file again does nothing.
          event.currentTarget.value = "";
          if (files.length > 0) add(files);
        }}
      />
      <button
        type="button"
        className="btn btn-sm"
        disabled={adding}
        onClick={() => input.current?.click()}
      >
        {adding ? (
          <span className="loading loading-dots loading-xs" aria-hidden />
        ) : (
          <FileUp className="size-4" aria-hidden />
        )}
        {adding ? "Adding files" : "Add files"}
      </button>
    </>
  );
}
