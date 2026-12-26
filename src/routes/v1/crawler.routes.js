const express = require('express');
const router = express.Router();
const crawlerController = require('../../controllers/crawler.controller');

/** @route POST /api/v1/crawler/jobs      Crawl link video theo user TikTok/Douyin ({ urls, max }) */
router.post('/jobs', crawlerController.create);

/** @route GET  /api/v1/crawler/jobs      Các job gần đây (không kèm video) */
router.get('/jobs', crawlerController.list);

/** @route GET  /api/v1/crawler/jobs/:id  Tiến độ + video của 1 job */
router.get('/jobs/:id', crawlerController.get);

/** @route POST /api/v1/crawler/downloads        Tải video ({ items } từ kết quả crawl hoặc { urls }) */
router.post('/downloads', crawlerController.download);

/** @route POST /api/v1/crawler/publish         Tải + ghép âm thanh + xếp lịch đăng lên YouTube (xem controller) */
router.post('/publish', crawlerController.publish);

/** @route GET  /api/v1/crawler/jobs/:id/uploads  Trạng thái upload YouTube của các video trong job */
router.get('/jobs/:id/uploads', crawlerController.uploads);

/** @route POST /api/v1/crawler/jobs/:id/cancel   Dừng job tải */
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

module.exports = router;
