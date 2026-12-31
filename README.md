# 嘉林藥品

Astro、EmDash 與 Cloudflare Workers Free 專案。此私有庫保存站台原始碼與建置工具。實際 D1、R2、登入工作階段、寄送設定、商品素材來源、隔離驗收副本與歷史報告留在原環境。

## 表單

一般聯絡與商品詢價共用 `/api/inquiry-send/`。伺服器從已發布型錄核對選品，使用 D1 管理受理編號、頻率限制及重送。Brevo 受理後才送 LINE。若 LINE 失敗，使用同一張收據重試時不重寄已受理的信。

中英文表單會附上清單中的所有品項及數量，清單空白時送出一般留言。送出期間按鈕顯示轉圈並停用，失敗時保留填寫內容並提示重試。收到有效受理回應後，切換到 01 無橫幅完成頁，顯示「表單已送出。」與「感謝您的來信，我們會盡快與您聯繫。」並提供回首頁連結。受理編號保留在管理者通知中。此次以隔離環境模擬寄送，正式網域啟用後仍須確認實際通知的公開商品縮圖。

- 私有測試站與公開交付版共用同一份表單、送件 API 及 Turnstile 驗證。勾選同意後才載入元件，後端核對驗證結果、網站主機名與 inquiry 動作。缺少金鑰時表單關閉。
- 嘉林私有測試站保留 Access，先驗證簽章、發行者、有效期限與受眾，再檢查 Turnstile。私有通知保留品名、規格及數量，不附受保護的圖檔。Turnstile 由專案獨立的 Windows 設定檔及兩項 Worker Secrets 提供，與通知設定分開。
- 正式版須配置核定的 HTTPS 來源、通知綁定及正式網域，並確認 Widget 授權該主機名。公開型錄圖片使用同站 96px JPEG。Email 列全部品項，LINE 最多列三項。一般聯絡不顯示商品區。私有部署不會發布正式站。
- 本機預覽及模擬不發送通知。一次設定工具為 `scripts/inquiry-settings.ps1`，設定以目前 Windows 使用者身分保存在專案資料夾外。私有 Worker 使用專屬 Secret。變更本機設定後，須另行更新該 Worker 的 Secret。

## 開發

依 `package.json` 指定的 Node 版本執行 `npm ci`。本機 D1、媒體與 Cloudflare 隔離登入須另外準備。請勿在已有資料的站點重跑空庫初始化。

```sh
node scripts/p5-inquiry.mjs --no-report
node scripts/p5-cloud-test.mjs
node --test scripts/images4b-guard.test.mjs
```

以上指令使用記憶體資料庫或本機檔案。實際部署另須審核目標、資源綁定和 Access，既有私有部署工具需要原工作站保存的前一版建置與核對資料。
