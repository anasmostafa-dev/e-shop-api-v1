const sharp = require("sharp");
// eslint-disable-next-line node/no-missing-require
const { v4: uuidv4 } = require("uuid");

const asyncHandler = require("express-async-handler");
const categoryModel = require("../models/categoryModel");
const factory = require("./factoryHandler");
const { uploadSingleImg } = require("../middlewares/uploadImageMiddleware");
const productModel = require("../models/productModel");
const uploadToCloudinary = require("../utils/uploadToCloudinary");

// upload single image
exports.uploadeCategoryImg = uploadSingleImg("image");

// image processing
exports.resizeImageCategory = asyncHandler(async (req, res, next) => {
  if (req.file) {
    const imageBuffer = await sharp(req.file.buffer)
      .resize(600, 600, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 93 })
      .toBuffer();

    const publicId = `category-${uuidv4()}-${Date.now()}`;
    req.body.image = await uploadToCloudinary(
      imageBuffer,
      "e-shop/categories",
      publicId,
    );
  }

  next();
});

// @route  : GET /api/v1/categories/
// @desc   : GET all Category
// @access : Public
exports.getAllCategories = factory.getAll(categoryModel);

// @route  : GET /api/v1/categories/:id
// @desc   : Get Specific Category
// @access : public
exports.getCategory = factory.getOne(categoryModel);

// @route  : POST /api/v1/categories/
// @desc   : Create Category
// @access : Private
exports.createCategory = factory.createOne(categoryModel);

// @route  : PUT /api/v1/categories/:id
// @desc   : Update specific Category
// @access : Private
exports.updateCategory = factory.updateOne(categoryModel);

// @route  : DELETE /api/v1/categories/:id
// @desc   : Delete specific Category
// @access : Private
exports.deleteCategory = factory.deleteOne(categoryModel);

// @route   : GET /api/v1/categories/stats
// @desc    : Get categories KPIs (total & active categories)
// @access  : protected/admin-manager
exports.getCategoriesStats = asyncHandler(async (req, res, next) => {
  const statsResult = await categoryModel.aggregate([
    {
      $lookup: {
        from: productModel.collection.name,
        localField: "_id",
        foreignField: "category",
        as: "linkedProducts",
      },
    },
    {
      $addFields: {
        hasProducts: { $gt: [{ $size: "$linkedProducts" }, 0] },
        isExplicitlyActive: {
          $cond: [
            { $ne: ["$isActive", undefined] },
            { $eq: ["$isActive", true] },
            true,
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        totalCategories: { $sum: 1 },
        activeCategories: {
          $sum: {
            $cond: [{ $and: ["$isExplicitlyActive", "$hasProducts"] }, 1, 0],
          },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalCategories: 0,
    activeCategories: 0,
  };

  const totalCategories = doc.totalCategories || 0;
  const activeCategories = doc.activeCategories || 0;
  const inactiveOrEmpty = Math.max(0, totalCategories - activeCategories);

  res.status(200).json({
    status: "Success",
    data: {
      totalCategories,
      activeCategories,
      inactiveOrEmpty,
    },
  });
});

// @route   : GET /api/v1/categories/top-selling
// @desc    : Get top selling categories by revenue & sold units
// @access  : protected/admin-manager
exports.getTopCategories = asyncHandler(async (req, res, next) => {
  const limit = Math.min(Number(req.query.limit) || 5, 20);

  let orderModel;
  try {
    orderModel = require("../models/orderModel");
  } catch (err) {
    orderModel = null;
  }

  if (orderModel) {
    const topFromOrders = await orderModel.aggregate([
      {
        $match: {
          status: { $nin: ["cancelled", "canceled", "refunded"] },
        },
      },
      { $unwind: "$cartItems" },
      {
        $lookup: {
          from: productModel.collection.name,
          localField: "cartItems.product",
          foreignField: "_id",
          as: "productDoc",
        },
      },
      { $unwind: { path: "$productDoc", preserveNullAndEmptyArrays: true } },
      {
        $addFields: {
          categoryId: {
            $ifNull: ["$cartItems.category", "$productDoc.category"],
          },
          lineRevenue: {
            $multiply: [
              { $ifNull: ["$cartItems.quantity", 1] },
              {
                $ifNull: [
                  "$cartItems.price",
                  { $ifNull: ["$productDoc.price", 0] },
                ],
              },
            ],
          },
          lineQty: { $ifNull: ["$cartItems.quantity", 1] },
        },
      },
      { $match: { categoryId: { $ne: null } } },
      {
        $group: {
          _id: "$categoryId",
          revenue: { $sum: "$lineRevenue" },
          soldUnits: { $sum: "$lineQty" },
        },
      },
      {
        $lookup: {
          from: categoryModel.collection.name,
          localField: "_id",
          foreignField: "_id",
          as: "categoryDoc",
        },
      },
      { $unwind: "$categoryDoc" },
      { $sort: { revenue: -1, soldUnits: -1 } },
      { $limit: limit },
      {
        $project: {
          _id: "$categoryDoc._id",
          name: "$categoryDoc.name",
          image: "$categoryDoc.image",
          revenue: { $round: ["$revenue", 2] },
          soldUnits: 1,
        },
      },
    ]);

    if (topFromOrders.length > 0) {
      return res.status(200).json({
        status: "Success",
        data: topFromOrders,
      });
    }
  }


  const topFromProducts = await productModel.aggregate([
    { $match: { category: { $ne: null } } },
    {
      $addFields: {
        soldCount: { $max: [0, { $ifNull: ["$sold", 0] }] },
        effectivePrice: {
          $cond: [
            {
              $and: [
                { $ne: ["$priceAfterDiscount", null] },
                { $gt: ["$priceAfterDiscount", 0] },
              ],
            },
            "$priceAfterDiscount",
            { $max: [0, { $ifNull: ["$price", 0] }] },
          ],
        },
      },
    },
    {
      $group: {
        _id: "$category",
        soldUnits: { $sum: "$soldCount" },
        revenue: { $sum: { $multiply: ["$soldCount", "$effectivePrice"] } },
      },
    },
    {
      $lookup: {
        from: categoryModel.collection.name,
        localField: "_id",
        foreignField: "_id",
        as: "categoryDoc",
      },
    },
    { $unwind: "$categoryDoc" },
    { $sort: { revenue: -1, soldUnits: -1 } },
    { $limit: limit },
    {
      $project: {
        _id: "$categoryDoc._id",
        name: "$categoryDoc.name",
        image: "$categoryDoc.image",
        revenue: { $round: ["$revenue", 2] },
        soldUnits: 1,
      },
    },
  ]);

  res.status(200).json({
    status: "Success",
    data: topFromProducts,
  });
});
