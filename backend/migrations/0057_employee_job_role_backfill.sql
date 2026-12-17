-- Set the employee-facing rank/role for every employee.
-- Match the four employee names as recorded in production after trimming surrounding whitespace.
-- This migration changes only employees.job_role; security roles and other fields remain untouched.
UPDATE employees
SET job_role = CASE TRIM(COALESCE(name, ''))
  WHEN 'المعتز بالله فوزي كنو' THEN 'نقيب'
  WHEN 'غسان صالح كنو' THEN 'مقدم'
  WHEN 'محمد جمال الشيخ حسين' THEN 'ملازم أول'
  WHEN 'عماد عبد الجبار خورشيد' THEN 'مساعد أول'
  ELSE 'شرطي'
END;
