# PTIT Scheduler (v3.4.0)

Extension Chrome/Edge (Manifest V3) **100% offline** hỗ trợ sinh viên PTIT xem ma trận thời khóa biểu 20 tuần, tự động xếp lịch tối ưu và gắn sao lớp ưu tiên lên đầu bảng đăng ký trực tiếp trên trang đăng ký môn học `https://dkmh.ptit.edu.vn/course-registration/`.

> **An toàn & Riêng tư:** Chỉ đọc thụ động dữ liệu danh sách nhóm tổ , **tuyệt đối không** gọi API đăng ký , không tự tích checkbox đăng ký và không gửi dữ liệu ra ngoài.

---

## 1. Cách cài đặt

### Bước 1: Tải về và giải nén
1. Ở trang GitHub này, bấm nút màu xanh **`<> Code`** (góc trên bên phải danh sách file) → chọn **Download ZIP**.
2. Mở thư mục `Downloads`, chuột phải vào file `ptit-scheduler-extension-main.zip` → chọn **Extract All...** (*Giải nén*).
3. Nên chuyển thư mục vừa giải nén sang một chỗ cố định (ví dụ `Documents` hoặc ổ `D:\`) và **không xóa thư mục này** sau khi cài, vì trình duyệt đọc trực tiếp từ đó.

*(Nếu bạn biết dùng Git, có thể thay Bước 1 bằng lệnh: `git clone https://github.com/trungduc81/ptit-scheduler-extension.git`.)*

### Bước 2: Mở trang Tiện ích của trình duyệt
Mở trình duyệt bạn dùng để đăng ký môn học, gõ địa chỉ tương ứng vào thanh URL rồi nhấn **Enter**:
* **Google Chrome:** `chrome://extensions`
* **Cốc Cốc:** `coccoc://extensions`
* **Microsoft Edge:** `edge://extensions`

### Bước 3: Tải tiện ích vào trình duyệt
1. Bật công tắc **Developer mode** (*Chế độ dành cho nhà phát triển*) ở góc trên bên phải.
2. Bấm nút **Load unpacked** (*Tải tiện ích đã giải nén*).
3. Chọn **đúng thư mục có chứa trực tiếp file `manifest.json`** bên trong rồi bấm **Select Folder**.

> **Lỗi hay gặp:** Khi giải nén file ZIP, Windows/WinRAR thường tạo 2 lớp thư mục lồng nhau (`ptit-scheduler-extension-main\ptit-scheduler-extension-main\`). Nếu bạn chọn nhầm thư mục bọc bên ngoài, trình duyệt sẽ báo *"Tệp kê khai bị thiếu hoặc không thể đọc được"* — chỉ cần mở vào **thư mục con bên trong** (nơi thấy file `manifest.json`) rồi chọn lại là được.

### Bước 4: Mở trang ĐKMH PTIT
Truy cập `https://dkmh.ptit.edu.vn/course-registration/` và đăng nhập như bình thường. Thanh **PTIT Scheduler** sẽ tự động hiển thị phía trên mục **ĐIỀU KIỆN LỌC**.

*(Khi có bản cập nhật mới: tải lại file ZIP, ghi đè vào thư mục cũ, bấm nút **Reload / Tải lại** trên thẻ tiện ích ở Bước 2 rồi tải lại trang ĐKMH.)*

---

## 2. Tổng quan cách sử dụng

### 2.1. Môn được xếp lịch = các môn đang hiện trong bảng ĐKMH
* Khi trang ĐKMH tải xong (hoặc khi bạn đổi **ĐIỀU KIỆN LỌC** / bấm **Làm mới**), extension tự động bắt toàn bộ dữ liệu `w-locdsnhomto`.
* API của trường luôn trả về mọi môn; **ĐIỀU KIỆN LỌC** chỉ được trang lọc trên trình duyệt. Vì vậy PTIT Scheduler **xếp lịch cho đúng các môn đang hiện trong bảng "DANH SÁCH MÔN HỌC MỞ ĐĂNG KÝ"** — muốn bớt/thêm môn, hãy đổi **ĐIỀU KIỆN LỌC** hoặc dùng ô tìm kiếm của bảng. Nên chọn **Số dòng: Tất cả** để bảng hiện đủ môn.

### 2.2. Bấm vào bảng & Ma trận 20 tuần
* **Ghim nhóm:** Bấm vào một dòng nhóm lớp trên bảng ĐKMH → dòng đó được tô xanh và nhóm đó bị **ghim cứng** (máy giữ nguyên nhóm này khi xếp lịch); lịch hiển thị ngay trên ma trận 20 tuần: **mỗi môn một màu riêng** (ô màu tương ứng ở đầu mỗi dòng trong danh sách lớp bên dưới), ô đỏ `x` là trùng lịch. Bấm lại để bỏ ghim; nút **Xóa chọn** (cạnh nút **Làm mới** của bảng ĐKMH) bỏ hết.
* **Lọc lớp còn chỗ:** nút **Còn chỗ** cạnh nút **Làm mới** chỉ hiện các lớp có cột **Còn lại** > 0 (nút chuyển xanh và ghi số dòng đang ẩn); bấm lần nữa để hiện lại tất cả. Chỉ ẩn dòng trên bảng, không đụng tới ô **CHỌN**; trạng thái bật/tắt được nhớ cho lần sau.
* Các môn chưa ghim nhóm thì máy được tự do chọn nhóm tốt nhất.
* **Khung giờ ma trận:** Tiết 1–5 (`7h–11h`), Tiết 6 (`12h`, nghỉ trưa), Tiết 7–14 (`13h–20h`).

### 2.3. Bộ lọc: ① Môn xếp lịch · ② Bắt buộc · ③ Ưu tiên · ④ Giảng viên theo môn
* **① Môn xếp lịch:** danh sách các môn đang hiện trong bảng *DANH SÁCH MÔN HỌC MỞ ĐĂNG KÝ* (kèm số TC và số nhóm còn chỗ). Tick để chọn môn được xếp lịch, bỏ tick để không xếp môn đó (bỏ tick cũng bỏ ghim nhóm của môn ấy); nút **Tất cả** / **Bỏ hết** để chọn nhanh. Đã bấm Lọc một lần thì đổi tick sẽ tự xếp lại. Danh sách tự làm mới khi bạn đổi **ĐIỀU KIỆN LỌC** của trang.
* **② Bắt buộc *(không đạt sẽ loại)*:** bấm trực tiếp:
  * Công tắc *Chỉ lớp còn chỗ* (`sl_cl > 0`).
  * *Nghỉ hẳn*: bấm các ô `T2 … CN` (ô đỏ = nghỉ).
  * *Tối đa ngày lên trường / tuần* và *Tối đa tiết / ngày* (mức `4 · 6 · 8 · 10` tiết ≈ 1–2,5 buổi).
* **③ Ưu tiên *(chấm điểm 0–100)*:** tick để bật — *Ưu tiên nghỉ thứ* (có nút nhanh *Cuối tuần*), *Ít tiết trống giữa buổi*, *Học ít ngày nhất*, *Học ít buổi nhất* (buổi sáng = tiết 1–6, buổi chiều = tiết 7–12; gom lịch vào ít buổi, VD học cả ngày T2 tính 2 buổi, chỉ sáng T2 + sáng T3 cũng 2 buổi), *Tránh tiết* (bấm các tiết 1–14). Dùng `▲` `▼` để đổi thứ tự (#1 quan trọng nhất).
  * Tiêu chí bật mà chưa có tác dụng (VD: *Tránh tiết* chưa chọn tiết, hoặc thứ muốn nghỉ đã *Nghỉ hẳn* ở ②) hiện nhãn **chưa tính** và **không chiếm trọng số** của các tiêu chí khác.
* **④ Giảng viên theo môn:** mỗi môn được chọn ở ① có danh sách giảng viên. Bấm tên để chuyển **xanh = chỉ học GV này** → **đỏ = loại** → bỏ chọn. Cả hai đều là điều kiện **bắt buộc** và chỉ áp dụng **cho đúng môn đó** (loại thầy X ở môn A không ảnh hưởng môn B): chọn xanh thì máy chỉ xếp các nhóm do GV đó dạy (chọn xanh nhiều GV = được học với bất kỳ ai trong số đó). Dòng *còn x/y nhóm* cho biết số nhóm của môn còn qua được các điều kiện bắt buộc; nếu không còn phương án nào, mục gợi ý sẽ đề xuất bỏ bắt buộc GV.
  * Cạnh tên môn hiện **"còn x/y nhóm"** thỏa các điều kiện bắt buộc; báo đỏ **"không còn nhóm nào"** ngay khi bạn lọc quá tay.
* **Buổi tối online:** nhóm có phòng `TRANS` (VD: `305-NT, TRANS`) học online từ tiết 13. Các buổi này **không tính là lên trường**: không tính vào *Tối đa tiết / ngày*, *Tối đa ngày lên trường / tuần*, *Ít tiết trống*, *Học ít ngày nhất* và *Học ít buổi nhất*.
* Mọi thay đổi **tự xếp lịch lại** sau khoảng nửa giây (vẫn có nút **Lọc · Xếp lịch**). Bộ lọc được **lưu lại** cho lần mở sau. Nút **↶ Hoàn tác** lưu 10 bước gần nhất, kể cả việc ghim/bỏ ghim nhóm trên bảng.

### 2.4. Kết quả, Phân tích điểm & Chẩn đoán vô nghiệm
* Bộ giải tìm **Top 10 phương án đa dạng tốt nhất**; dùng nút `< Trước` / `Sau >` **ngay dưới ma trận thời khóa biểu** để duyệt.
* Các lớp của phương án đang xem được **tô xanh trên bảng ĐKMH** (giống khi bấm thủ công), tiện dò và tick đăng ký.
* **Danh sách môn của phương án** (dưới ma trận): mỗi môn một dòng cùng màu với ma trận, ghi mã môn, nhóm/tổ và giảng viên. Bấm **×** để bỏ môn khỏi lịch: máy xếp lại ngay không có môn đó (nếu đang xem nhóm tự bấm thì chỉ bỏ nhóm đó). Môn đã bỏ hiện ở dòng **Đã bỏ khỏi lịch** và được bỏ tick ở mục **① Môn xếp lịch** — bấm vào chip hoặc tick lại để lấy lại; **↶ Hoàn tác** cũng khôi phục được.
* Khung **Phân tích điểm** (ngay dưới thanh chuyển phương án) hiển thị tổng điểm, tổng số tín chỉ và mức trừ điểm của từng tiêu chí ưu tiên trên phương án đang xem.
* Nếu ràng buộc quá chặt khiến **không có lịch phù hợp**, extension tự động hiển thị tối đa 3 **gợi ý tháo gỡ tối thiểu** (1–2 điều kiện) kèm nút **Áp dụng** và giải thích cặp lớp ghim bị trùng giờ.
* Nếu có lớp thiếu/lỗi dữ liệu TKB hoặc trang tải thiếu, banner cảnh báo sẽ liệt kê rõ từng lớp bị bỏ qua; dữ liệu cũ hơn 10 phút sẽ hiện nhắc tìm kiếm lại để cập nhật sĩ số.

### 2.5. Gắn sao lớp ưu tiên → đẩy lên đầu bảng
* Mỗi dòng (lớp tín chỉ) trong bảng **DANH SÁCH MÔN HỌC MỞ ĐĂNG KÝ** có thêm nút **☆** ở bên phải.
* Bấm **☆** → lớp đó thành **★** và được **đưa lên đầu bảng** (vạch vàng bên trái). Lớp gắn sao trước đứng trên. Bấm **★** lần nữa để bỏ.
* **Mỗi môn chỉ gắn sao được 1 lớp.** Gắn sao một lớp khác của cùng môn sẽ **thay** lớp cũ (giữ nguyên thứ hạng ★), lớp cũ trở về vị trí cũ trong bảng.
* Bấm sao **không** tick ô CHỌN và không làm gì khác trên trang của trường.
* Các lớp đã gắn sao hiện ở mục **★ Lớp ưu tiên** ngay dưới thanh chuyển phương án (bên dưới ma trận): dùng `‹` `›` để đổi thứ tự, `×` để bỏ, **Bỏ hết sao** để xoá tất cả. Danh sách được lưu lại cho các lần mở sau; đổi cột sắp xếp của bảng vẫn giữ lớp có sao ở trên cùng.
* **Gắn sao cả phương án:** khi đang xem một phương án trên ma trận, bấm nút **☆ Gắn sao phương án này** (cạnh `< Trước` / `Sau >`) để gắn sao lớp của từng môn trong phương án đó (môn có tổ thực hành thì gắn sao dòng tổ; lớp đã gắn sao trước đó của cùng môn sẽ được thay) → chúng lên đầu bảng, tiện tick đăng ký. Bấm **★ Bỏ sao phương án này** để bỏ.
* Khi bỏ sao, dòng đó **trở về đúng vị trí cũ** trong bảng (theo cách sắp xếp hiện tại của trang).
* *Lưu ý:* chỉ đẩy được các dòng đang hiển thị ở trang hiện tại của bảng — nên chọn **Số dòng: Tất cả**.
