const express = require('express');
const router = express.Router();
const crawlerController = require('../../controllers/crawler.controller');

/** @route POST /api/v1/crawler/jobs      Crawl link video theo user TikTok/Douyin ({ urls, max }) */
router.post('/jobs', crawlerController.create);

/** @route GET  /api/v1/crawler/jobs      Các job gần đây (không kèm video) */
router.get('/jobs', crawlerController.list);

/** @route GET  /api/v1/crawler/jobs/:id  Tiến độ + video của 1 job */
router.get('/jobs/:id', crawlerController.get);

/** @route DELETE /api/v1/crawler/jobs/:id  Xoá job crawl + file kết quả đã lưu */
router.delete('/jobs/:id', crawlerController.removeJob);

/** @route POST /api/v1/crawler/downloads        Tải thử video từ link dán tay ({ urls }), lưu vào downloads/ */
router.post('/downloads', crawlerController.download);

/** @route POST /api/v1/crawler/jobs/:id/cancel   Dừng job crawl */
router.post('/jobs/:id/cancel', crawlerController.cancel);

/** @route GET    /api/v1/crawler/sounds   File .wav có thể ghép vào cuối video */
router.get('/sounds', crawlerController.listSounds);

/** @route POST   /api/v1/crawler/sounds   Thêm file .wav (multipart, field "file") */
router.post('/sounds', crawlerController.uploadSound);

/** @route GET    /api/v1/crawler/cookies            Trạng thái cookie đã lưu (không trả giá trị) */
router.get('/cookies', crawlerController.cookieStatus);

/** @route PUT    /api/v1/crawler/cookies/:platform  Lưu cookie tiktok|douyin ({ cookies }) */
router.put('/cookies/:platform', crawlerController.saveCookies);

/** @route DELETE /api/v1/crawler/cookies/:platform  Xoá cookie đã lưu */
router.delete('/cookies/:platform', crawlerController.clearCookies);

/** @route POST   /api/v1/crawler/schedule/preview  Kiểm tra file CSV hẹn giờ ({ rows }), không ghi DB */
router.post('/schedule/preview', crawlerController.schedulePreview);

/** @route POST   /api/v1/crawler/schedule          Tạo bản ghi hẹn giờ ({ rows: [{ link, channelName, time }] }) */
router.post('/schedule', crawlerController.scheduleCreate);

/** @route GET    /api/v1/crawler/scheduled         Các bản ghi hẹn giờ + trạng thái */
router.get('/scheduled', crawlerController.scheduleList);

/** @route DELETE /api/v1/crawler/scheduled/:id     Xoá bản ghi (không xoá khi đang chạy) */
router.delete('/scheduled/:id', crawlerController.scheduleRemove);

/** @route POST   /api/v1/crawler/scheduled/:id/retry  Chạy lại bản ghi lỗi */
router.post('/scheduled/:id/retry', crawlerController.scheduleRetry);

module.exports = router;
