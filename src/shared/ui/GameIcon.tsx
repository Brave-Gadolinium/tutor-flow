import type { CSSProperties } from "react";

const paths: Record<string, string> = {
  home: "M3 10.8 12 3l9 7.8V21H3z M9 21v-7h6v7",
  user: "M20 21a8 8 0 0 0-16 0 M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z",
  cap: "m2 9 10-5 10 5-10 5Z M6 11.5V17c3 2.5 9 2.5 12 0v-5.5 M22 9v6",
  clipboard: "M9 4h6v4H9z M9 5H5v16h14V5h-4 M9 12h6 M9 16h4",
  chart: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0Z M8 6H4v2a4 4 0 0 0 4 4 M16 6h4v2a4 4 0 0 1-4 4 M12 13v5 M8 21h8 M9 18h6",
  book: "M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Z M12 6v14",
  calendar: "M5 5h14v16H5z M5 10h14 M8 3v4 M16 3v4 M9 14h2 M14 14h2 M9 17h2",
  map: "m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3Z M9 3v15 M15 6v15",
  gift: "M3 9h18v12H3z M3 9V6h18v3 M12 6v15 M12 6c-3-5-7-3-5 0 M12 6c3-5 7-3 5 0",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.7 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L4 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H3v-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9L4 7l2.8-2.7.1.1a1.7 1.7 0 0 0 1.9.3A1.7 1.7 0 0 0 10 3.1V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.7 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1H21v4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
  arrowRight: "M4 12h16 M14 6l6 6-6 6",
  arrowLeft: "M20 12H4 M10 6l-6 6 6 6",
  chevronDown: "m6 9 6 6 6-6",
  chevronRight: "m9 6 6 6-6 6",
  check: "m4 12 5 5L20 6",
  lock: "M6 11h12v10H6z M8 11V7a4 4 0 0 1 8 0v4 M12 15v3",
  star: "m12 2.8 2.8 5.9 6.4.9-4.7 4.5 1.2 6.4-5.7-3-5.7 3 1.2-6.4L2.8 9.6l6.4-.9Z",
  flame: "M12 22c4 0 7-2.7 7-6.6 0-3.6-2.5-5.5-3.7-8.7-1.8 1.4-2.5 3-2.6 4.5C11.4 9.6 10 7.1 9 4c-3 2.5-4.9 6.2-4.9 9.3C4.1 18 7.2 22 12 22Z M12 18c-1.5 0-2.5-1.1-2.5-2.4 0-1.1.8-1.9 1.8-3.2 1 1.3 3.2 2.2 3.2 4.1 0 1.2-1 1.5-2.5 1.5Z",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z M12 6v6l4 2",
  play: "M7 4.5v15l13-7.5Z",
  edit: "M4 20h4L20 8l-4-4L4 16Z M13.5 6.5l4 4",
  link: "M10 13a5 5 0 0 0 7 .4l3-3a5 5 0 0 0-7-7l-1.7 1.7 M14 11a5 5 0 0 0-7-.4l-3 3a5 5 0 0 0 7 7l1.7-1.7",
  paperclip: "m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 1 1-2.4-2.4l7.8-7.8",
  send: "M22 2 11 13 M22 2l-7 20-4-9-9-4Z",
  image: "M3 4h18v16H3z M3 16l5-5 4 4 3-3 6 6 M8.5 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  bold: "M7 4h6a4 4 0 0 1 0 8H7Z M7 12h7a4 4 0 0 1 0 8H7Z",
  italic: "M19 4h-9 M14 20H5 M15 4 9 20",
  underline: "M6 3v7a6 6 0 0 0 12 0V3 M4 21h16",
  code: "m8 6-6 6 6 6 M16 6l6 6-6 6 M14 4l-4 16",
  list: "M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01",
  listOrdered: "M10 6h11 M10 12h11 M10 18h11 M4 4h1v4 M4 4 3 5 M3 11h2l-2 3h2 M3 16h2v2H3v2h2",
  quote: "M4 11h6v6H4z M14 11h6v6h-6z M6 11c0-3 1-5 4-6 M16 11c0-3 1-5 4-6",
  sparkles: "m12 3 1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8Z M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z M5 2l.7 1.8L7.5 4.5 5.7 5.2 5 7l-.7-1.8L2.5 4.5l1.8-.7Z",
  close: "M5 5l14 14 M19 5 5 19",
  medal: "M8 2h8l-2 8h-4Z M12 22a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z M12 12.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3Z",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  bolt: "m13 2-9 12h7l-1 8 9-12h-7Z",
  crown: "m2 8 5 4 5-8 5 8 5-4-2 12H4Z M5 17h14",
  headphones: "M4 14v-3a8 8 0 0 1 16 0v3 M4 14h4v6H5a1 1 0 0 1-1-1Z M20 14h-4v6h3a1 1 0 0 0 1-1Z",
  neck: "M6 9a6 6 0 1 1 12 0v1 M6 9l6 5 6-5 M12 14v7 M8 21h8 M6 9H4v8h2Z M18 9h2v8h-2Z",
  mountain: "m2 20 6-11 4 6 3-5 7 10Z M15 5l1-3 1 3 3 1-3 1-1 3-1-3-3-1Z",
  bag: "M5 8h14l1 13H4Z M9 8V6a3 3 0 0 1 6 0v2",
  sword: "m14 3 7 7-9 9-4-4Z M8 15l-5 5 M6 13l5 5 M15 9l-4 4",
  heart: "M12 21C5 16 2 12.5 2 8.8 2 5.6 4.4 3 7.6 3c1.8 0 3.3.8 4.4 2.2C13.1 3.8 14.6 3 16.4 3 19.6 3 22 5.6 22 8.8c0 3.7-3 7.2-10 12.2Z",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z M12 11v6 M12 7h.01",
  plus: "M12 5v14 M5 12h14",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8",
  layers: "m12 2 10 6-10 6L2 8Z M2 12l10 6 10-6 M2 16l10 6 10-6",
  task: "M9 5h11 M9 12h11 M9 19h11 M3 5h.01 M3 12h.01 M3 19h.01",
  dashboard: "M4 20V10 M10 20V4 M16 20v-7 M22 20H2",
  wallet: "M3 6h17v14H3z M3 10h17 M16 15h3",
  file: "M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6 M9 16h6",
};

export type IconName = keyof typeof paths | string;

export function GameIcon({
  name,
  size = 20,
  stroke = 1.8,
  fill = "none",
  className,
  style,
}: {
  name: IconName;
  size?: number;
  stroke?: number;
  fill?: string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`gi ${className ?? ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
    >
      <path d={paths[name] ?? paths.star} />
    </svg>
  );
}
