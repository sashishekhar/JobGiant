import { ImageResponse } from "next/og";

// App icons drawn in code (no image files to maintain): /icon/192 and /icon/512.
export function generateImageMetadata() {
  return [192, 512].map((px) => ({ id: String(px), size: { width: px, height: px }, contentType: "image/png" }));
}

export default async function Icon({ id }: { id: Promise<string> | string }) {
  const px = Number(await id);
  return new ImageResponse(<Logo px={px} />, { width: px, height: px });
}

export function Logo({ px }: { px: number }) {
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)",
        color: "#f8fafc",
        fontSize: px * 0.42,
        fontWeight: 800,
        letterSpacing: -px * 0.02,
      }}
    >
      JG
    </div>
  );
}
