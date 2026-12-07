const express = require('express');
const router = express.Router();
const orderController = require('../controllers/orderController');
const authenticate = require('../middleware/authenticate');
const authorize = require('../middleware/authorize');

router.use(authenticate, authorize('buyer'));

router.post('/', orderController.checkout);
router.get('/', orderController.getMyOrders);
router.delete('/history', orderController.deleteHistory);
router.get('/splits/:splitId', orderController.getOrderSplitById);
router.get('/:id', orderController.getOrderById);

module.exports = router;
