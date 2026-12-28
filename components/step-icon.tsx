const paths = [
  'M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 7h.1',
  'M4 5h16v12H9l-5 4ZM8 9h8M8 13h5',
  'M3 5h18v14H3ZM3 6l9 7 9-7',
  'M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 20a7 6 0 0 1 14 0M15 11l2 2 5-5',
  'M21 3 3 10l8 3 3 8ZM11 13 21 3',
  'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
];
export function StepIcon({ index }: { index: number }) {
  return (
    <svg
      aria-hidden
      className={`step-icon icon-${index}`}
      width="30"
      height="30"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={paths[index]} />
    </svg>
  );
}
