type Props = {
  direction: "in" | "out";
};

export default function AttendanceActionIcon({ direction }: Props) {
  const entering = direction === "in";

  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
    >
      {entering ? (
        <>
          <path d="M19.5 4.5h7a1.5 1.5 0 0 1 1.5 1.5v20a1.5 1.5 0 0 1-1.5 1.5h-7" />
          <path d="M4 16h16" />
          <path d="m14 10 6 6-6 6" />
          <path d="M23 10v12" />
        </>
      ) : (
        <>
          <path d="M12.5 4.5h-7A1.5 1.5 0 0 0 4 6v20a1.5 1.5 0 0 0 1.5 1.5h7" />
          <path d="M28 16H12" />
          <path d="m18 10-6 6 6 6" />
          <path d="M8 10v12" />
        </>
      )}
    </svg>
  );
}
