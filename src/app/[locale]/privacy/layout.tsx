import type { Metadata } from "next";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

const privacyTitles: Record<string, string> = {
  fr: "Politique de confidentialité — Le REM est-il en panne?",
  en: "Privacy policy — Is the REM down?",
};

const privacyDescriptions: Record<string, string> = {
  fr: "Politique de confidentialité du site et de l'application Android REM Status.",
  en: "Privacy policy for the website and the REM Status Android app.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const title = privacyTitles[locale] ?? privacyTitles.fr;
  const description = privacyDescriptions[locale] ?? privacyDescriptions.fr;

  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default function PrivacyLayout({ children }: Props) {
  return children;
}
