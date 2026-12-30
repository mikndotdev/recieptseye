import type { Upload } from "./useUploads";

export function UploadLog({
  uploads,
  onRetry,
}: {
  uploads: Upload[];
  onRetry: (id: number, photo: Blob) => void;
}) {
  if (uploads.length === 0) return <p>No photos sent yet.</p>;
  return (
    <ul className="list" aria-live="polite">
      {uploads.map((item) => (
        <li key={item.id} className="list-row items-center">
          <span>Photo {item.id}</span>
          {item.status === "failed" ? (
            <>
              <span className="text-error">Not sent</span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onRetry(item.id, item.photo)}
              >
                Retry
              </button>
            </>
          ) : (
            <span className="text-right">
              {item.status === "sent" ? (
                "Sent"
              ) : (
                <span className="loading loading-dots loading-sm" aria-label="Sending" />
              )}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}
