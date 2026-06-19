import { fetchStatusData } from "@/lib/status-fetcher";
import StatusClient from "./StatusClient";

export const revalidate = 10;

export default async function HomePage() {
  const initialData = await fetchStatusData();
  return <StatusClient initialData={initialData} />;
}
