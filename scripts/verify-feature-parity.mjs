import { readFile } from "node:fs/promises";

const matrix = await readFile("docs/FEATURE-PARITY-MATRIX.md", "utf8");
const required = [
  "تسجيل الدخول والجلسات",
  "الحضور والانصراف",
  "GPS وQR",
  "المناوبات",
  "الموظفون",
  "الطلبات",
  "الإجازات",
  "الإشعارات",
  "التقارير",
  "الأرشيف",
  "الإعدادات",
  "إعادة الضبط",
  "الصلاحيات",
  "التحديثات",
  "العمل دون اتصال",
];
const missing = required.filter((feature) => !matrix.includes(`| ${feature} |`));
if (missing.length) {
  throw new Error(`Feature parity matrix is incomplete: ${missing.join(", ")}`);
}
if (!matrix.includes("main") || !matrix.includes("flutter-mobile-app")) {
  throw new Error("Feature parity matrix must name both independent branches.");
}
console.log(`Feature parity matrix verified (${required.length} features).`);
