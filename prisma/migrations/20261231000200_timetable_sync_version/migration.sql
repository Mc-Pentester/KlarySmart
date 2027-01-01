ALTER TABLE public."TimetableSlot"
  ADD COLUMN "syncVersion" integer NOT NULL DEFAULT 1;
ALTER TABLE public."TimetableSlot"
  ADD CONSTRAINT "TimetableSlot_syncVersion_check" CHECK ("syncVersion" >= 1);
