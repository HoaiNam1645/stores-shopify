# Macor Listing

Quản lý store Shopify và đăng sản phẩm theo template. Đặc tả: tài liệu "MVP: Hệ thống quản lý store và listing theo template".

| Thư mục | Vai trò | Cổng |
| --- | --- | --- |
| `api/` | NestJS 12 + Prisma 6 + Postgres | 4000 (`/api/*`) |
| `web/` | Next.js 16 (App Router) | 3000 |

Trình duyệt chỉ gọi `web`. `web` chuyển tiếp `/api/*` sang `api` (rewrite trong `web/next.config.ts`), nên cookie phiên là cookie cùng origin, `httpOnly`.

## Chạy lần đầu

```bash
# 1. Database (Postgres đang chạy ở localhost:5432)
createdb macor_listing
createdb macor_listing_test   # cho test e2e

# 2. API
cd api
cp .env.example .env          # điền JWT_SECRET, ENCRYPTION_KEY (lệnh sinh khoá có trong file)
npm install
npx prisma migrate dev
npm run seed -- admin@congty.com "Tên Admin"   # in mật khẩu tạm một lần
npm run start:dev

# 3. Web (terminal khác)
cd web
npm install
npm run dev                   # http://localhost:3000
```

Đăng nhập bằng mật khẩu tạm, hệ thống bắt đổi mật khẩu ngay.

`ENCRYPTION_KEY` mã hoá Client Secret và access token của store (AES-256-GCM). Đổi khoá thì secret đã lưu không đọc được nữa: phải nhập lại Client Secret cho từng store.

## Test

```bash
cd api
npm test            # unit
npm run test:e2e    # e2e trên macor_listing_test, Shopify được thay bằng bản giả
npm run lint
cd ../web && npm run test:unit && npx eslint src && npm run build
```

Test giao diện (Playwright, cần API đang chạy; web tự khởi động nếu chưa chạy):

```bash
cd web
npx playwright install chromium     # lần đầu
npm run test:e2e                    # chức năng, bố cục (tràn ngang, tab một dòng, cột thẳng), ảnh mốc, axe
npm run test:e2e:update             # chụp lại ảnh mốc sau khi đổi giao diện có chủ đích
npx playwright show-report          # báo cáo HTML, có trace khi test hỏng
```

Máy có app khác chiếm cổng 3000 thì chạy test bằng `E2E_BASE_URL=http://localhost:3001 npm run test:e2e` (Playwright tự mở Next ở cổng đó). Tài khoản test mặc định là tài khoản dev (`admin@macor.local`, `nv1@macor.local`); đổi bằng `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD`, `E2E_USER_EMAIL`, `E2E_USER_PASSWORD`. Test tự tạo và xoá template mã `E2E-SNAP`, không đụng dữ liệu khác. Ảnh mốc nằm ở `web/e2e/templates.spec.ts-snapshots/`.

## Đã làm

- Đăng nhập, đổi mật khẩu tạm bắt buộc, khoá 15 phút sau 5 lần sai, phiên trong cookie `httpOnly` (JWT 12 giờ).
- Quản lý tài khoản (Admin): tạo (sinh mật khẩu tạm), khoá / mở khoá, đặt lại mật khẩu, gán role. Không tự khoá hay tự đổi role của mình. Khoá, đặt lại mật khẩu, đổi role đều đăng xuất các phiên đang mở.
- Quản lý store (Admin): kiểm tra kết nối trước khi lưu, thêm, sửa tên, đổi Client ID/Secret (kiểm tra lại trước khi lưu), xoá, kiểm tra lại, xem Client ID/Secret bản rõ.
- Gán store cho User (Admin): từ trang chi tiết store hoặc trang Tài khoản. User chỉ thấy store được gán, không thấy Client ID. Admin dùng mọi store nên không gán. Nâng User lên Admin thì bỏ các gán cũ. Module mới làm việc với một store phải kiểm tra quyền qua `StoreAccessService` (`api/src/access`).
- Kiểm tra store lấy token bằng client credentials, đọc scope (đủ 6 scope MVP chưa), tiền tệ, múi giờ, theme chính, số sản phẩm, số đơn hôm nay theo múi giờ store.
- Job định kỳ (`STORE_SYNC_MINUTES`, mặc định 10 phút, 0 = tắt): làm mới trạng thái, số sản phẩm, đơn hôm nay của mọi store; dùng lại token còn hạn, token bị thu hồi thì xin lại một lần, Client Secret sai hoặc app bị gỡ thì chuyển Token lỗi. Chỉ chạy một job mỗi tiến trình: khi chạy nhiều instance API cần thêm khoá dùng chung (`@nestjs/locks`).
- Chưa làm: webhook `app/uninstalled` (cần địa chỉ công khai, làm khi deploy).
- Template sản phẩm (Admin sửa, User chỉ xem): 1–3 option tự đặt tên; giá theo 3 lớp (nhóm biến thể, nhóm sau ghi đè nhóm trước → phụ phí cộng dồn → sửa riêng / tắt từng biến thể); SKU theo mẫu `{{template}}-{{product}}-{{option}}`; mô tả, SEO, handle có biến; mặc định khi đăng (danh mục Shopify tìm trực tiếp, tags, collection theo handle, theme template, tồn kho); form cá nhân hoá 8 loại trường, có điều kiện hiện theo option. Engine duy nhất ở `api/src/templates/template-engine.ts` (xem trước, kiểm tra, CSV và đăng sản phẩm sau này đều dùng). Chống ghi đè khi hai Admin cùng sửa (version). Nhân bản, lưu trữ / khôi phục, xoá một hoặc nhiều template (còn sản phẩm trên store hoặc đang chờ đăng thì chặn xoá, chỉ lưu trữ được). Xuất CSV đúng cột `product_template.csv`. 4 mẫu khởi đầu: áo thun, cốc, lịch, trống.
- Kho theo biến thể: bật "Theo dõi tồn kho" ở template (số chung, số riêng từng biến thể, vẫn bán khi hết hàng) hoặc đặt riêng cho từng sản phẩm ở form đăng. Khi đăng, số lượng ghi vào kho mặc định của store (`productSet.inventoryQuantities`, cần scope `write_inventory` và `read_locations`). Đăng lại chỉ ghi biến thể mới hoặc có số vừa đổi (`listing_targets.stock` nhớ số đã ghi) để không trả lại số hàng đã bán; muốn ghi lại hết thì chọn "Ghi lại toàn bộ số lượng".
- Collections (`/collections`, `api/src/collections`): danh sách, tạo, sửa, xoá thẳng trên Shopify: tên, mô tả, ảnh, SEO, handle (tự chuyển hướng link cũ), thứ tự, ẩn/hiện trên Online Store, điều kiện tự động, thêm/gỡ sản phẩm. User chỉ xem, Admin mới ghi được. Dùng `sources` của API 2026-10 (`ruleSet` đã cũ); loại điều kiện chưa hỗ trợ (danh mục, metafield, cân nặng) được giữ nguyên. Template và form đăng chọn collection từ danh sách; bỏ chọn khi sửa thì chỉ gỡ collection do hệ thống gắn (`listing_targets.collections`). Đăng vào collection tự động mà sản phẩm không khớp điều kiện thì thêm tay. Gỡ sản phẩm khỏi collection tự động dùng phần loại trừ của nguồn (`exclusion`). Mutation tạo mới gọi với `once` để không gửi lại khi mất mạng.
- Menu (`/menus`, `api/src/menus`): danh sách, tạo, sửa, xoá menu điều hướng của store, tối đa 3 cấp. Mở menu nhận kèm dấu vân tay (hash của tên, handle, cây mục); khi lưu server đọc lại từ Shopify, khác thì trả 409. Luôn gửi cả cây kèm id mục cũ vì mục thiếu bị Shopify xoá; mục không đổi đích giữ nguyên type, url, resourceId, tags đọc từ Shopify (kể cả loại chưa sửa được: trang, blog, chính sách, metaobject…). Màn sửa collection có nút "Thêm vào menu". User chỉ xem, Admin mới ghi được. Cần scope `read_online_store_navigation` và `write_online_store_navigation`; cố ý không nằm trong `REQUIRED_SCOPES` hay `PUBLISH_SCOPES`, thiếu thì chỉ màn Menu báo. Thêm scope: Dev Dashboard → app → Versions → tạo version mới, thêm hai scope vào ô Scopes → Release; duyệt quyền mới trong Shopify admin của từng store; rồi bấm "Kiểm tra lại" ở trang Store. Thao tác cây ở `web/src/lib/menu-tree.ts`, test bằng `npm run test:unit` trong `web`.
- Ideas TikTok (`/ideas`): sản phẩm đang bán trên các shop TikTok của team (API Ideas của Feline, cấu hình `FELINE_IDEAS_URL`, `FELINE_IDEAS_TOKEN`, `FELINE_IDEAS_TEAM` trong `api/.env`). Dữ liệu lưu ở bảng `idea_stores`, `idea_products`; chỉ kéo lại khi Admin bấm Đồng bộ (chạy nền, có tiến độ; lỗi giữa chừng giữ dữ liệu cũ). Chi tiết sản phẩm lấy từ Feline lần đầu mở rồi lưu; nút “Làm mới từ TikTok” lấy bản mới. Mô tả được làm sạch (sanitize-html) trước khi lưu. Client tự giữ dưới giới hạn 60 request/phút của Feline.
- Đăng từ Ideas (`/publish?idea=<storeId>:<productId>`, nút “Đăng lên Shopify” ở trang chi tiết): form đăng điền sẵn tên (bỏ tiền tố kiểu “[MADE IN US]”), mô tả TikTok (chọn được mô tả template) và toàn bộ ảnh. Server tải ảnh TikTok về storage của Macor (link TikTok có chữ ký hết hạn) và nhớ theo đường dẫn ở bảng `idea_images`, nên mở lại không tải lại. Option, giá, SKU lấy từ template; giá trị/tổ hợp TikTok không bán bị tắt sẵn và báo rõ, ảnh màu gán đúng màu. Lượt đăng ghi nguồn (`listings.source_*`): Ideas hiện badge “Đã đăng”, đăng lại cùng store thì cảnh báo (không chặn).
- Đăng hàng loạt (`/publish/bulk`): tick sản phẩm trên lưới Ideas (tối đa 50, giữ khi đổi trang, lưu trong sessionStorage của tab) → template mặc định tự nhận diện cho từng sản phẩm (hoặc chọn một template cho cả lô; đổi riêng từng dòng ở cột Template), store, trạng thái (mặc định Draft), nguồn mô tả → bảng xem lại kiểm tra từng dòng (`POST /api/listing-batches/review`, chưa tải ảnh): sửa tên, bỏ tick; dòng lỗi không đăng được, dòng đã đăng lên store đó bỏ tick sẵn. Tạo lô (`listing_batches`, `listing_batch_items`) rồi chạy nền: `BatchRunner` tải ảnh, khớp template, tạo lượt đăng → hàng đợi đăng như thường. Trang tiến độ `/publish/batches/:id` tự cập nhật, thử lại sản phẩm lỗi (lỗi chuẩn bị chạy lại; lỗi đăng thì đăng lại store lỗi). Lịch sử lọc theo lô bằng `?batch=`.
- Giá khi đăng từ Ideas: mặc định **giá TikTok từng biến thể** (template chỉ lo option, SKU, nội dung, danh mục, cân nặng, form). Mỗi biến thể template lấy giá các biến thể TikTok cùng giá trị option; nhiều biến thể TikTok dồn vào một (option template không có, ví dụ có/không in tên) thì lấy giá thấp nhất; giá gạch chỉ lấy khi TikTok có và lớn hơn giá bán (không có thì không dùng giá gạch template). Biến thể không có giá TikTok dùng giá template. Tuỳ chọn điều chỉnh (+/-%, +/-$, làm tròn lên .99, không bao giờ hạ giá) và chọn “Theo template”, cho cả đăng lẻ và lô (`price_source`, `price_rule` trên `listing_batches`). Lượt đăng có biến thể giá 0 bị chặn (lỗi `price-zero`); template vẫn được để giá 0.
- Đồng bộ sản phẩm với Shopify (`api/src/listings/product-sync.service.ts`): Shopify là nguồn đúng. Mỗi store đăng xong lưu `shop_status` (ACTIVE, DRAFT, ARCHIVED, DELETED), tên và handle trên store. Job chạy mỗi `PRODUCT_SYNC_MINUTES` phút (mặc định 5; 0 = tắt) và mỗi lần mở Lịch sử (`POST /api/listings/sync-shop`, một store tối đa mỗi phút), hỏi Shopify 100 sản phẩm một lần (`nodes`). Lượt đăng một store thì tên và Draft/Active theo store, để lần sửa sau không ghi đè thay đổi làm trên Shopify. Lịch sử hiện trạng thái thật (Active/Draft/Archived/Đã xoá), mặc định ẩn sản phẩm đã xoá trên mọi store (lọc “Trên store” để xem); sản phẩm đã xoá không sửa được (đăng mới nếu muốn), không còn tính “Đã đăng” ở Ideas và không bị cảnh báo trùng khi đăng lại. Webhook `products/update`, `products/delete` để cập nhật tức thì làm khi deploy có URL công khai.
- Tự nhận diện template (`GET /api/ideas/products/:storeId/:productId/suggest`, `api/src/ideas/template-suggest.ts`): so sản phẩm TikTok với mọi template đang dùng được. Điểm = tỷ lệ biến thể TikTok template bán được (khớp tên giá trị option, bỏ qua option mẫu thiết kế/ghi chú tên) + độ vừa của template (không thừa kiểu) + option TikTok template có đủ + cùng loại sản phẩm theo từ khoá tên (áo, quarter zip, cốc, bình, lịch…). Chỉ **tự chọn** (`high`) khi khớp ≥ 90% biến thể, cùng loại, template không có chiều option TikTok không bán, không có template khác loại sát điểm; `medium` = chọn sẵn nhưng phải xác nhận (form đăng: nút “Đúng template này”; đăng hàng loạt: bỏ tick sẵn, tick = xác nhận); `low` = phải chọn tay. So khớp giá trị bỏ qua hoa thường, dấu, thứ tự từ, chữ “with”, sửa lỗi chính tả hay gặp (Cremic, Sweashirt, Dark Header…). Thử trên 150 sản phẩm bán chạy (30/11/2026): 137 tự chọn (rà tay: đúng hết), 7 cần xác nhận, 6 chọn tay (poster, giấy gói, cốc gộp màu với dung tích).
- Nhập template từ JSON (Admin, `/templates/import`): đọc danh sách option + biến thể (gồm định dạng `shopify_options`), sản phẩm Shopify REST/GraphQL, template xuất từ Macor, nhiều template một lần. Tự dựng nhóm giá phủ đúng tổ hợp có thật, suy mã SKU từ SKU gốc và luôn thêm `{{product}}`, đối chiếu ngược từng biến thể với JSON, cảnh báo mô tả/tag/danh mục sai loại. Bộ chuyển ở `api/src/templates/template-import.ts`, mẫu thử ở `api/test/fixtures/`.
- Từ khoá cấm (Admin): thêm nhiều dòng một lần, mỗi từ có nhóm và mức Chặn đăng / Chỉ cảnh báo. So khớp không phân biệt hoa thường và dấu, chỉ khớp nguyên từ (`api/src/keywords/keyword-matcher.ts`, dùng chung cho bước kiểm tra khi đăng).
- Đăng sản phẩm (Admin, User lên store được gán): form 4 phần + xem trước và kiểm tra trực tiếp; ảnh lưu một lần trên DigitalOcean Spaces (`SPACES_*`, thư mục `<SPACES_PREFIX>/uploads/`, file riêng tư) hoặc ở `UPLOAD_DIR` khi chưa cấu hình Spaces; chuyển ảnh cũ lên Spaces bằng `npm run storage:migrate`; hàng đợi trong Postgres (`listing_targets`), 8 bước mỗi store; thử lại không tạo trùng nhờ metafield `macor.listing_id` (kiểu `id`, tự tạo lần đầu đăng lên store). Sản phẩm List Ideas tự lấy ngẫu nhiên tối đa 10 review có nội dung sang `mc_review`, retry không tạo trùng và giữ review nhập tay. Sửa sản phẩm đã đăng giữ handle, dùng lại ảnh đã có trên Shopify. Các hành vi Shopify đã kiểm trên store thật được ghi đầu `api/src/listings/shopify-catalog.ts`.
- Lịch sử đăng (Admin mọi lượt, User của mình), lọc, xuất CSV sản phẩm chuẩn Shopify kèm URL ảnh CDN.
- Thống kê (Admin): job kéo ShopifyQL vào `analytics_daily` / `analytics_breakdowns` cùng chu kỳ `STORE_SYNC_MINUTES`; màn tổng quan và chi tiết store chỉ đọc bảng này. Quy đổi USD theo tỷ giá ECB (api.frankfurter.dev, chỉ gửi mã tiền và ngày); tiền không có tỷ giá (VND…) được báo và không cộng vào tổng.
- Nhật ký audit cho mọi thao tác quản trị và mỗi lần xem secret (bảng `audit_logs`).

## API

| Method | Đường dẫn | Quyền |
| --- | --- | --- |
| POST | `/api/auth/login`, `/api/auth/logout` | Công khai |
| GET | `/api/auth/me` | Đã đăng nhập |
| POST | `/api/auth/change-password` | Đã đăng nhập |
| GET, POST | `/api/users` | Admin |
| PATCH | `/api/users/:id` (name, role) | Admin |
| POST | `/api/users/:id/lock`, `/unlock`, `/reset-password` | Admin |
| GET | `/api/stores` | Admin (mọi store), User (store được gán) |
| GET, PUT | `/api/stores/:id/members` (`userIds`) | Admin |
| PUT | `/api/users/:id/stores` (`storeIds`) | Admin |
| GET, PATCH, DELETE | `/api/stores/:id` | Admin |
| POST | `/api/stores`, `/api/stores/verify` | Admin |
| POST | `/api/stores/:id/check`, `/api/stores/:id/credentials` | Admin |
| GET | `/api/templates` (`?archived=1`), `/api/templates/:id`, `/api/templates/kinds` | Admin, User (chỉ template đang dùng) |
| POST, PUT | `/api/templates`, `/api/templates/:id` (kèm `version`) | Admin |
| POST | `/api/templates/preview`, `/:id/duplicate`, `/:id/archive`, `/:id/restore` | Admin |
| DELETE | `/api/templates/:id` (409 khi còn sản phẩm trên store hoặc đang chờ đăng) | Admin |
| POST | `/api/templates/import/preview` (`{ json }`, chưa lưu gì) | Admin |
| GET | `/api/templates/presets`, `/presets/:id`, `/taxonomy?q=`, `/:id/export.csv?title=` | Admin |
| GET, POST, PATCH, DELETE | `/api/keywords`, `/api/keywords/:id`; POST `/api/keywords/check` | Admin |
| POST, GET | `/api/uploads`, `/api/uploads/:id` | Đã đăng nhập (User chỉ ảnh của mình) |
| POST | `/api/listings/preview`, `/api/listings/store-checks`, `/api/listings` | Admin, User |
| GET, PUT | `/api/listings/:id`; POST `/:id/targets/:targetId/retry` | Admin, User (lượt của mình) |
| GET | `/api/listings` (lọc `q`, `createdById`, `storeId`, `state`, `from`, `cursor`), `/facets`, `/export.csv?ids=` | Admin, User (lượt của mình) |
| GET | `/api/analytics/overview`, `/api/analytics/stores/:id`, `/stores/:id/export.csv`; POST `/api/analytics/refresh` | Admin |
| GET | `/api/ideas/summary`, `/stores`, `/products`, `/products/:storeId/:productId`, `/sync` | Đã đăng nhập |
| POST | `/api/ideas/products/:storeId/:productId/refresh`, `/prepare` (điền sẵn + tải ảnh), `/match` (khớp template) | Đã đăng nhập |
| POST | `/api/ideas/sync` (đồng bộ nền) | Admin |
| GET, POST | `/api/listing-batches`, `/api/listing-batches/:id`; POST `/review`, `/:id/retry` | Đã đăng nhập (User: store được gán, lô của mình) |
| GET | `/api/health` | Công khai |
