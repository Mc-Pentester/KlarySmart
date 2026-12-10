-- Add explicit educational stage classification without rewriting applied migrations.
ALTER TABLE public."SchoolClass"
  ADD COLUMN "educationStage" varchar(30) NOT NULL DEFAULT 'OTHER';

-- Normalize recognizable legacy grade labels to the canonical values accepted by
-- the class editor. Unknown/custom values remain intact and are classified OTHER.
WITH normalized AS (
  SELECT
    "id",
    "gradeLevel",
    regexp_replace(
      translate(
        lower(btrim("gradeLevel")),
        'éèêëàâäîïôöùûüç',
        'eeeeaaaiioouuuc'
      ),
      '[^a-z0-9]',
      '',
      'g'
    ) AS grade_key
  FROM public."SchoolClass"
),
classified AS (
  SELECT
    "id",
    "gradeLevel",
    CASE
      WHEN grade_key IN ('petitesection', 'petitesectionmaternelle') THEN 'Petite section'
      WHEN grade_key IN ('moyennesection', 'moyennesectionmaternelle') THEN 'Moyenne section'
      WHEN grade_key IN ('grandesection', 'grandesectionmaternelle') THEN 'Grande section'
      WHEN grade_key ~ '^(1|2|3|4)(ere|er|e)?af$' THEN
        CASE substring(grade_key FROM '^[0-9]+')
          WHEN '1' THEN '1ère AF'
          WHEN '2' THEN '2ème AF'
          WHEN '3' THEN '3ème AF'
          WHEN '4' THEN '4ème AF'
        END
      WHEN grade_key ~ '^(5|6)(eme|e)?af$' THEN
        CASE substring(grade_key FROM '^[0-9]+')
          WHEN '5' THEN '5ème AF'
          WHEN '6' THEN '6ème AF'
        END
      WHEN grade_key ~ '^(7|8|9)(eme|e)?af$' THEN
        CASE substring(grade_key FROM '^[0-9]+')
          WHEN '7' THEN '7ème AF'
          WHEN '8' THEN '8ème AF'
          WHEN '9' THEN '9ème AF'
        END
      WHEN grade_key IN ('ns1', 'ns2', 'ns3', 'ns4') THEN upper(grade_key)
      ELSE NULL
    END AS canonical_grade
  FROM normalized
)
UPDATE public."SchoolClass" AS school_class
SET
  "educationStage" = CASE
    WHEN classified.canonical_grade IN ('Petite section','Moyenne section','Grande section') THEN 'PRESCHOOL'
    WHEN classified.canonical_grade IN ('1ère AF','2ème AF','3ème AF','4ème AF') THEN 'FUNDAMENTAL_1'
    WHEN classified.canonical_grade IN ('5ème AF','6ème AF') THEN 'FUNDAMENTAL_2'
    WHEN classified.canonical_grade IN ('7ème AF','8ème AF','9ème AF') THEN 'FUNDAMENTAL_3'
    WHEN classified.canonical_grade IN ('NS1','NS2','NS3','NS4') THEN 'SECONDARY'
    ELSE 'OTHER'
  END,
  "gradeLevel" = COALESCE(classified.canonical_grade, classified."gradeLevel")
FROM classified
WHERE school_class."id" = classified."id";

ALTER TABLE public."SchoolClass"
  ADD CONSTRAINT "SchoolClass_education_stage_check"
  CHECK ("educationStage" IN ('PRESCHOOL','FUNDAMENTAL_1','FUNDAMENTAL_2','FUNDAMENTAL_3','SECONDARY','OTHER'));

COMMENT ON COLUMN public."SchoolClass"."educationStage"
  IS 'Educational cycle: preschool, Haitian fundamental cycles 1-3, secondary, or other.';
