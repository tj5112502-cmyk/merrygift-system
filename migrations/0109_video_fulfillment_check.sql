-- 已完成寄样的履约查询进度独立保存。只登记查过的申请编号、固定状态和时间，不保存接口原文或新的账号副本。
ALTER TABLE video_recovery ADD COLUMN fulfillment_check TEXT CHECK(fulfillment_check IS NULL OR json_valid(fulfillment_check));
