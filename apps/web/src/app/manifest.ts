import type { MetadataRoute } from "next";

/** Lets Daljir One be added to a phone's home screen with the brand icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Daljir One",
    short_name: "Daljir One",
    description: "One Platform. Every Business.",
    start_url: "/dashboard",
    display: "standalone",
    background_color: "#f4f7fc",
    theme_color: "#000922",
    icons: [
      { src: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
