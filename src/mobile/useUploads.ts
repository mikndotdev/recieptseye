import { useRef, useState } from "react";
import { toast } from "sonner";
import { callApi } from "./api";

export type Upload = { id: number } & (
  | { status: "sending" }
  | { status: "sent" }
  | { status: "failed"; photo: Blob }
);

async function send(photo: Blob) {
  const response = await callApi("/api/photos", {
    method: "POST",
    body: photo,
  });
  if (response.ok) return;
  if (response.status === 401) throw new Error("Scan the QR code again");
  if (response.status === 409)
    throw new Error("Open a workspace on the computer first");
  if (response.status === 413) throw new Error("This photo is too large");
  if (response.status === 415) throw new Error("This file type isn't supported");
  throw new Error(`The computer returned an error (${response.status})`);
}

/** Photos sent since the page was opened, newest first. */
export function useUploads() {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const nextId = useRef(1);

  async function run(id: number, photo: Blob) {
    const update = (upload: Upload) =>
      setUploads((all) => all.map((old) => (old.id === id ? upload : old)));

    update({ id, status: "sending" });
    try {
      await send(photo);
      update({ id, status: "sent" });
    } catch (error) {
      // fetch throws a TypeError when it can't connect.
      const message =
        error instanceof TypeError
          ? "Can't reach the computer"
          : (error as Error).message;
      update({ id, status: "failed", photo });
      // One toast per cause, however many photos fail.
      toast.error("Couldn't send photo", { id: message, description: message });
    }
  }

  function upload(photo: Blob) {
    const id = nextId.current++;
    setUploads((all) => [{ id, status: "sending" }, ...all]);
    run(id, photo);
  }

  return { uploads, upload, retry: run };
}
