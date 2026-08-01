import { fetchMonthlyStats } from "@/lib/stats-fetcher";
import StatsClient from "./StatsClient";

export const revalidate = 300;

export default async function StatsPage() {
  const stats = await fetchMonthlyStats();
  return <StatsClient stats={stats} />;
}
