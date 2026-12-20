import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import type { AuditReport } from "@/lib/api";

export function FraudChart({ report }: { report: AuditReport }) {
  const legit = Math.max(0, report.total_commits - report.suspicious_commits);
  const pieData = [
    { name: "Legitimate", value: legit },
    { name: "Flagged", value: report.suspicious_commits },
  ];

  const COLORS = ["#238636", "#da3633"];

  const barData = Object.entries(report.gap_distribution || {}).map(
    ([name, count]) => ({
      name,
      count,
    })
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 w-full h-[420px] md:h-[320px] pb-2">
      {/* Donut */}
      <div className="flex flex-col items-center min-h-0">
        <h3 className="text-xs font-medium text-[#8b949e] mb-1 shrink-0">
          Flagged Ratio
        </h3>
        <div className="w-full flex-1 min-h-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart margin={{ top: 4, right: 8, bottom: 4, left: 8 }}>
              <Pie
                data={pieData}
                cx="50%"
                cy="50%"
                innerRadius={48}
                outerRadius={70}
                paddingAngle={4}
                dataKey="value"
                stroke="none"
              >
                {pieData.map((_, index) => (
                  <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{
                  backgroundColor: "#161b22",
                  borderColor: "#30363d",
                  color: "#c9d1d9",
                }}
                itemStyle={{ color: "#c9d1d9" }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Bar chart */}
      <div className="flex flex-col items-center min-h-0">
        <h3 className="text-xs font-medium text-[#8b949e] mb-1 shrink-0">
          Time Gap Distribution (hours)
        </h3>
        <div className="w-full flex-1 min-h-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barData}
              margin={{ top: 8, right: 12, left: 0, bottom: 30 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#30363d" />
              <XAxis
                dataKey="name"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "#8b949e", fontSize: 11 }}
                tickMargin={8}
                interval={0}
              />
              <YAxis
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "#8b949e", fontSize: 11 }}
                allowDecimals={false}
                width={40}
                tickMargin={4}
              />
              <Tooltip
                cursor={{ fill: "#21262d" }}
                contentStyle={{
                  backgroundColor: "#161b22",
                  borderColor: "#30363d",
                  color: "#c9d1d9",
                }}
              />
              <Bar dataKey="count" fill="#58a6ff" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}