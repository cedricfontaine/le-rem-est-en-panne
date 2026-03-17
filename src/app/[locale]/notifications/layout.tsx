import type { Metadata } from "next";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

const titles: Record<string, string> = {
  fr: "Notifications — Le REM est-il en panne? — Statut en temps réel",
  en: "Notifications — Is the REM down? — Real-time status",
};

const descriptions: Record<string, string> = {
  fr: "Configurez vos alertes de notification pour vos trajets habituels en REM.",
  en: "Set up notification alerts for your regular REM trips.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const title = titles[locale] ?? titles.fr;
  const description = descriptions[locale] ?? descriptions.fr;

  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default function NotificationsLayout({ children }: Props) {
  return children;
}
