import { ImageResponse } from "next/og";
import { Logo } from "./icon";

// Home-screen icon for iOS.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(<Logo px={180} />, size);
}
