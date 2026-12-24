const reviewModel = require("../models/reviewModel");
const factory = require("./factoryHandler");
const asyncHandler = require("express-async-handler");

// @desc   : MW
exports.createFilterObject = (req, res, next) => {
  let filterObject = {};
  if (req.params.productId) filterObject = { product: req.params.productId };
  req.filterObj = filterObject;

  next();
};

// @route  : GET /api/v1/reviews
// @desc   : GET all reviews
// @access : Public
exports.getAllReviews = factory.getAll(reviewModel);

// @route  : GET /api/v1/reviews/:id
// @desc   : Get Specific review
// @access : public
exports.getReview = factory.getOne(reviewModel);

// @route  : POST /api/v1/categories/:categoryId/subcategory
// @desc   : MW for createReview --> Nested Route
// @access : public
exports.setProductIdAndUserIdToBody = (req, res, next) => {
  if (!req.body.product) req.body.product = req.params.productId;
  req.body.user = req.user._id;

  next();
};

// @route  : POST /api/v1/reviews
// @desc   : Create review
// @access : Private/protect/user
exports.createReview = factory.createOne(reviewModel);

// @route  : PUT /api/v1/reviews/:id
// @desc   : Update specific review
// @access : Private/protect/user
exports.updateReview = factory.updateOne(reviewModel);

// @route  : DELETE /api/v1/reviews/:id
// @desc   : Delete specific review
// @access : Private/protect/user-admin-manager
exports.deleteReview = factory.deleteOne(reviewModel);

// @route  : GET /api/v1/reviews/stats
// @desc   : Get reviews KPIs & statistics (Admin/Manager)
// @access : protected/admin-manager
exports.getReviewsStats = asyncHandler(async (req, res, next) => {
  const statsResult = await reviewModel.aggregate([
    {
      $addFields: {
        safeRating: { $ifNull: ["$rating", 0] },
      },
    },
    {
      $group: {
        _id: null,
        totalReviews: { $sum: 1 },
        avgRating: { $avg: "$safeRating" },
        positiveReviews: {
          $sum: {
            $cond: [{ $gte: ["$safeRating", 4] }, 1, 0],
          },
        },
        needsReviewCount: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $gt: ["$safeRating", 0] },
                  { $lte: ["$safeRating", 2] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalReviews: 0,
    avgRating: 0,
    positiveReviews: 0,
    needsReviewCount: 0,
  };

  const totalReviews = doc.totalReviews || 0;
  const positiveReviews = doc.positiveReviews || 0;
  const needsReviewCount = doc.needsReviewCount || 0;
  const avgRating = Number(Number(doc.avgRating || 0).toFixed(2));
  const positiveRate =
    totalReviews > 0 ? Math.round((positiveReviews / totalReviews) * 100) : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalReviews,
      avgRating,
      positiveReviews,
      needsReviewCount,
      positiveRate,
    },
  });
});
