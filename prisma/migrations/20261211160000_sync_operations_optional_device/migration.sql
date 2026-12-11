-- Allow authenticated web-origin changes to enter the shared sync journal without impersonating a device.
-- Existing device-originated operations retain their Device foreign key.
ALTER TABLE public."SyncOperation" ALTER COLUMN "deviceId" DROP NOT NULL;
