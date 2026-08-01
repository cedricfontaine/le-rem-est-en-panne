import type { Metadata } from "next";

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

const statsTitles: Record<string, string> = {
  fr: "Fiabilité du REM — Incidents des 12 derniers mois",
  en: "REM reliability — Incidents over the last 12 months",
};

const statsDescriptions: Record<string, string> = {
  fr: "Visualisez la fiabilité du REM : incidents par mois, jours sans interruption et temps d'interruption sur les 12 derniers mois.",
  en: "See REM reliability: incidents per month, days without interruption and downtime over the last 12 months.",
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const title = statsTitles[locale] ?? statsTitles.fr;
  const description = statsDescriptions[locale] ?? statsDescriptions.fr;

  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { title, description },
  };
}

export default function StatsLayout({ children }: Props) {
  return children;
}
