import { Card, CardContent } from "@/components/ui/card";
import { TriangleAlert } from "lucide-react";
import {
  getAttendanceDataQualityLabel,
  summarizeAttendanceDataQuality,
  type AttendanceDataQualityRow,
} from "@/lib/attendanceDataQuality";

export default function AttendanceDataQualityNotice({
  rows,
}: {
  rows: AttendanceDataQualityRow[];
}) {
  const summary = summarizeAttendanceDataQuality(rows);
  if (!summary.total || !summary.needsReview) return null;

  return (
    <Card
      role="status"
      aria-live="polite"
      className="border-amber-500/30 bg-amber-500/5"
    >
      <CardContent className="flex items-start gap-3 p-4">
        <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="min-w-0 space-y-2">
          <h2 className="font-bold">تنبيه جودة البيانات التاريخية</h2>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
            <span>دقيق: {summary.exact}</span>
            <span>معاد بناؤه: {summary.reconstructed}</span>
            <span>غير مكتمل: {summary.incomplete}</span>
            <span>غير مصنف: {summary.unknown}</span>
          </div>
          {summary.reconstructed > 0 && (
            <p className="text-sm text-muted-foreground">
              السجلات المعاد بناؤها مشتقة من البيانات التاريخية المتاحة عند
              غياب لقطة جدول أصلية كاملة؛ لا تعاملها كسجلات تاريخية مؤكدة قبل
              مراجعتها، خصوصاً عند المطابقة المالية أو احتساب الرواتب.
            </p>
          )}
          {(summary.incomplete > 0 || summary.unknown > 0) && (
            <p className="text-sm font-semibold text-destructive">
              توجد سجلات غير مكتملة أو غير مصنفة؛ لا تعتمد عليها قبل مراجعة
              مصادرها.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
