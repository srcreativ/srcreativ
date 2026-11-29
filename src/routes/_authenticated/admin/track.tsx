import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Analytics } from "../admin";
import { SITE } from "@/lib/site-config";
import { adminApi } from "@/lib/admin-api";

export const Route = createFileRoute("/_authenticated/admin/track")({
  head: () => ({
    meta: [
      { title: `Tracking | ${SITE.name} Admin` },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: TrackingPage,
});

function TrackingPage() {
  const { data = { events: [], views: 0, inquiries: 0 } } = useQuery({
    queryKey: ["visitor-event-stream"],
    queryFn: async () => {
      return adminApi<{
        events: {
          id: string;
          created_at: string;
          path: string;
          language: string | null;
        }[];
        views: number;
        inquiries: number;
      }>("/api/admin/analytics");
    },
    refetchInterval: 30_000,
  });
  const events = data.events;
  const conversion = data.views
    ? ((data.inquiries / data.views) * 100).toFixed(1)
    : "0.0";

  return (
    <div className="space-y-8">
      <Analytics />
      <section className="grid gap-4 md:grid-cols-2">
        <Metric
          label="Recorded visits"
          value={data.views.toString()}
          detail="Real page-view events in the last 30 days"
        />
        <Metric
          label="Inquiry conversion"
          value={`${conversion}%`}
          detail={`${data.inquiries} submitted inquiries / ${data.views} recorded visits`}
        />
      </section>
      <section className="overflow-hidden rounded-3xl border border-[#d8b76c]/25 bg-card shadow-lg shadow-black/10">
        <div className="flex items-center justify-between border-b border-border px-6 py-5">
          <h2 className="text-lg font-light">Live Visitor Event Stream</h2>
          <span className="inline-flex items-center gap-2 text-xs text-emerald-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400" /> Refreshes
            every 30s
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="border-b border-border bg-background/60 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
              <tr>
                <th className="px-4 py-3">Time (IST)</th>
                <th className="px-4 py-3">Event ID</th>
                <th className="px-4 py-3">Route</th>
                <th className="px-4 py-3">Event</th>
                <th className="px-4 py-3">Language</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {events.map((event) => (
                <tr
                  key={event.id}
                  className="transition-colors hover:bg-primary/5"
                >
                  <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                    {new Date(event.created_at).toLocaleTimeString("en-IN", {
                      hour12: false,
                      timeZone: "Asia/Kolkata",
                    })}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-primary">
                    evt_{event.id.slice(0, 6)}
                  </td>
                  <td className="px-4 py-3 font-mono text-primary">
                    {event.path}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded border border-border bg-background px-2 py-1 font-mono text-xs">
                      page_view
                    </span>
                  </td>
                  <td className="px-4 py-3">{event.language || "Unknown"}</td>
                </tr>
              ))}
              {!events.length && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-muted-foreground"
                  >
                    No visitor events have been recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <section className="rounded-xl border border-[#d8b76c]/25 bg-card p-5 shadow-lg shadow-black/10">
      <p className="eyebrow">{label}</p>
      <p className="mt-3 text-3xl font-light text-[#f3d18a]">{value}</p>
      <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
    </section>
  );
}
