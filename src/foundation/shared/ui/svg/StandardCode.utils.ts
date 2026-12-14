// 型定義
export type Cell = [number, number];

// カラーテーマ定義。サイトの紙・墨・罫・朱（globals.css のトークンと同じ値）だけで塗り分ける。
// SVG の属性に直接渡すため、CSS 変数ではなく値で持つ。
export const THEME_COLORS = {
  light: {
    stroke: "#161514", // 墨
    border: "#5c5852", // 淡い墨
    hover: {
      primary: "#161514", // 指した列の見出し（墨の地に紙の文字）
      secondary: "#e3e0da", // 指した行・列の見出し
      highlight: "#c9c4bc", // 指した文字
      rowHighlight: "#f2f1ee", // 同じ行の文字
      colHighlight: "#f2f1ee", // 同じ列の文字
      b1b4: "#161514", // 指した下位 4 ビット（墨の地に紙の文字）
    },
    text: {
      normal: "#161514",
      hover: "#fcfcfb",
      accent: "#c8361c", // 朱
    },
  },
  dark: {
    stroke: "#e9e5df",
    border: "#a39e96",
    hover: {
      primary: "#e9e5df",
      secondary: "#2e2c29",
      highlight: "#4a4640",
      rowHighlight: "#22201e",
      colHighlight: "#22201e",
      b1b4: "#e9e5df",
    },
    text: {
      normal: "#e9e5df",
      hover: "#131211",
      accent: "#ff6a48",
    },
  },
};

// ユーティリティ関数
const cellToBinary = ([x, y]: Cell) =>
  x.toString(2).padStart(3, "0") + y.toString(2).padStart(4, "0");

const cellToHex = ([x, y]: Cell) =>
  x.toString(16).padStart(1, "0") + y.toString(16).padStart(1, "0");

export const ASCII_TABLE: string[][] = [
  ["NUL", "DLE", "SP", "0", "@", "P", "`", "p"],
  ["SOH", "DC1", "!", "1", "A", "Q", "a", "q"],
  ["STX", "DC2", '"', "2", "B", "R", "b", "r"],
  ["ETX", "DC3", "#", "3", "C", "S", "c", "s"],
  ["EOT", "DC4", "$", "4", "D", "T", "d", "t"],
  ["ENQ", "NAK", "%", "5", "E", "U", "e", "u"],
  ["ACK", "SYN", "&", "6", "F", "V", "f", "v"],
  ["BEL", "ETB", "'", "7", "G", "W", "g", "w"],
  ["BS", "CAN", "(", "8", "H", "X", "h", "x"],
  ["HT", "EM", ")", "9", "I", "Y", "i", "y"],
  ["LF", "SUB", "*", ":", "J", "Z", "j", "z"],
  ["VT", "ESC", "+", ";", "K", "[", "k", "{"],
  ["FF", "FS", ",", "<", "L", "\\", "l", "|"],
  ["CR", "GS", "-", "=", "M", "]", "m", "}"],
  ["SO", "RS", ".", ">", "N", "^", "n", "~"],
  ["SI", "US", "/", "?", "O", "_", "o", "DEL"],
] as const;

export const cellToInfo = (cell: Cell | undefined) => {
  if (!cell) {
    return { char: undefined, hex: undefined, binary: undefined };
  }
  const [x, y] = cell;
  const char = ASCII_TABLE[y]?.[x];
  const hex = cellToHex([x, y]);
  const binary = cellToBinary([x, y]);
  return { char, hex, binary };
};

export const ASCII_TABLE_ATTR = {
  colNum: 8,
  rowNum: 16,
  x: 202,
  y: 162,
  cellWidth: 60,
  cellHeight: 32,
  offsetX: 15,
  offsetY: -10,
} as const;

export const LEFT_SIDE_ATTR = {
  y: ASCII_TABLE_ATTR.y,
  cellWidth: ASCII_TABLE_ATTR.x / 5,
  cellHeight: ASCII_TABLE_ATTR.cellHeight,
  offset: {
    x: 16,
    y: ASCII_TABLE_ATTR.offsetY,
  },
  fontSize: "0.8rem",
  color: {
    b1b4: {
      hover: {
        background: THEME_COLORS.light.hover.b1b4,
        text: THEME_COLORS.light.text.hover,
      },
    },
    column: {
      hover: {
        background: THEME_COLORS.light.hover.secondary,
      },
    },
  },
} as const;
