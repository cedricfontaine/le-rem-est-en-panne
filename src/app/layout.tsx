import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Le REM est-il en panne? — Statut en temps réel",
  description:
    "Vérifiez en temps réel si le REM (Réseau express métropolitain) de Montréal est en panne ou en maintenance.",
  icons: {
    icon: { url: "/favicon.png", type: "image/png", sizes: "32x32" },
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
