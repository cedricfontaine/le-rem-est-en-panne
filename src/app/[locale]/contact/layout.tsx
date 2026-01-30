import type { Metadata } from "next";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

const contactTitles: Record<string, string> = {
  fr: "Contact — Le REM est-il en panne? — Statut en temps réel",
  en: "Contact — Is the REM down? — Real-time status",
};

const contactDescriptions: Record<string, string> = {
  fr: "Une question ou un commentaire sur le site ? Contactez-nous.",
  en: "A question or comment about the site? Contact us.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const title = contactTitles[locale] ?? contactTitles.fr;
  const description = contactDescriptions[locale] ?? contactDescriptions.fr;

  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default function ContactLayout({ children }: Props) {
  return children;
}
