export interface NoticeText {
  text: string;
  error?: boolean;
}

/** A status line that screen readers announce. */
export function Notice({ value }: { value: NoticeText | null }) {
  return (
    <p className={value?.error ? "message error" : "message"} role="status">
      {value?.text}
    </p>
  );
}
