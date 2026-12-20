-- WhatsApp 跟进以店铺和申请为单位。没有行即待补录，不能用达人通讯录的旧号码推断本次接通。
-- 号码独立加密，不能随 kol_samples.* 返回。审批领取、跟进修改和查看均记不含号码的审计。
CREATE TABLE kol_sample_whatsapp (
  shop_id INTEGER NOT NULL,
  sample_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('reached','unreached')),
  phone_enc TEXT,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL,
  revision TEXT NOT NULL,
  PRIMARY KEY(shop_id,sample_id),
  FOREIGN KEY(shop_id,sample_id) REFERENCES kol_samples(shop_id,id),
  CHECK((state='reached' AND length(COALESCE(phone_enc,''))>0) OR (state='unreached' AND phone_enc IS NULL))
);
