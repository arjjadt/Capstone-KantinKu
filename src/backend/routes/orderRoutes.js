const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');
const { uploadPayment } = require('../middleware/upload');

router.use(authenticate, authorize('buyer'));

router.post('/', orderController.checkout);
router.post('/:id/payment-proof', uploadPayment.single('proof'), orderController.uploadPaymentProof);
router.get('/', orderController.getMyOrders);
router.delete('/history', orderController.deleteHistory);
router.get('/splits/:splitId', orderController.getOrderSplitById);
router.get('/:id', orderController.getOrderById);

module.exports = router;
