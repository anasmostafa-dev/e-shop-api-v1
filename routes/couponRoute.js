const express = require("express");

const { protect, allowedTo } = require("../controllers/authController");
const {
  getAllCoupons,
  createCoupon,
  getCoupon,
  updateCoupon,
  deleteCoupon,
  getCouponsStats,
} = require("../controllers/couponController");

const router = express.Router();

router
  .route("/")
  .get(/* #swagger.tags = ['Coupons'] */ getAllCoupons)
  .post(
    protect,
    allowedTo("admin", "manager"),
    /* #swagger.tags = ['Coupons'] */ createCoupon,
  );

router
  .route("/stats")
  .get(protect, allowedTo("admin", "manager"), getCouponsStats);

router
  .route("/:id")
  .get(protect, /* #swagger.tags = ['Coupons'] */ getCoupon)
  .put(
    protect,
    allowedTo("admin", "manager"),
    /* #swagger.tags = ['Coupons'] */ updateCoupon,
  )
  .delete(
    protect,
    allowedTo("admin", "manager"),
    /* #swagger.tags = ['Coupons'] */ deleteCoupon,
  );

module.exports = router;
