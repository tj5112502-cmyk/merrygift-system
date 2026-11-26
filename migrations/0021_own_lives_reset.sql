-- 0020 首次同步直播时用了 account_type=ALL，混进了达人自己的直播；清空后按官方号 + 营销号重新同步
DELETE FROM own_lives;
