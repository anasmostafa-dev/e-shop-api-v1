const couponModel = require("../models/couponModel");
const factory = require("./factoryHandler");
const asyncHandler = require("express-async-handler");

// @route  : GET /api/v1/coupons
// @desc   : GET all coupons
// @access : Private
exports.getAllCoupons = factory.getAll(couponModel);

// @route  : GET /api/v1/coupons/:id
// @desc   : Get Specific coupon
// @access : Private
exports.getCoupon = factory.getOne(couponModel);

// @route  : POST /api/v1/coupon
// @desc   : Create coupon
// @access : Private
exports.createCoupon = factory.createOne(couponModel);

// @route  : PUT /api/v1/coupons/:id
// @desc   : Update specific coupon
// @access : Private
exports.updateCoupon = factory.updateOne(couponModel);

// @route  : DELETE /api/v1/coupons/:id
// @desc   : Delete specific coupon
// @access : Private
exports.deleteCoupon = factory.deleteOne(couponModel);

// @route   : GET /api/v1/coupons/stats
// @desc    : Get coupons KPIs (total, active, expired)
// @access  : protected/admin-manager
exports.getCouponsStats = asyncHandler(async (req, res, next) => {
  const now = new Date();

  const statsResult = await couponModel.aggregate([
    {
      $addFields: {
        parsedExpire: {
          $cond: [
            { $eq: [{ $type: "$expire" }, "date"] },
            "$expire",
            { $toDate: "$expire" },
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        totalCoupons: { $sum: 1 },
        activeCoupons: {
          $sum: {
            $cond: [{ $gte: ["$parsedExpire", now] }, 1, 0],
          },
        },
        expiredCoupons: {
          $sum: {
            $cond: [{ $lt: ["$parsedExpire", now] }, 1, 0],
          },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalCoupons: 0,
    activeCoupons: 0,
    expiredCoupons: 0,
  };

  const totalCoupons = doc.totalCoupons || 0;
  const activeCoupons = doc.activeCoupons || 0;
  const expiredCoupons = doc.expiredCoupons || 0;
  const activeRate =
    totalCoupons > 0 ? Math.round((activeCoupons / totalCoupons) * 100) : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalCoupons,
      activeCoupons,
      expiredCoupons,
      activeRate,
    },
  });
});
