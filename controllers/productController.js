const sharp = require("sharp");
// eslint-disable-next-line node/no-missing-require
const { v4: uuidv4 } = require("uuid");

const asyncHandler = require("express-async-handler");
const productModel = require("../models/productModel");
const factory = require("./factoryHandler");
const { uploadMultiImages } = require("../middlewares/uploadImageMiddleware");
const uploadToCloudinary = require("../utils/uploadToCloudinary");

exports.uploadImagesProduct = uploadMultiImages([
  { name: "coverImage", maxCount: 1 },
  { name: "images", maxCount: 6 },
]);

// 1- image processing for cover image
exports.resizeImageProduct = asyncHandler(async (req, res, next) => {
  if (req.files?.coverImage) {
    const coverId = `product-${uuidv4()}-${Date.now()}-cover`;
    const coverBuffer = await sharp(req.files.coverImage[0].buffer)
      .resize(1600, 1066, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();

    req.body.coverImage = await uploadToCloudinary(
      coverBuffer,
      "e-shop/products",
      coverId,
    );
  }

  let savedImages = [];
  if (req.body.images) {
    savedImages = Array.isArray(req.body.images)
      ? req.body.images
      : [req.body.images];
  }

  if (req.files?.images) {
    const newProcessedImages = await Promise.all(
      req.files.images.map(async (img, idx) => {
        const imgId = `product-${uuidv4()}-${Date.now()}-${idx + 1}`;

        const imgBuffer = await sharp(img.buffer)
          .resize(1600, 1066, { fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 88 })
          .toBuffer();

        return uploadToCloudinary(imgBuffer, "e-shop/products", imgId);
      }),
    );

    req.body.images = [...savedImages, ...newProcessedImages];
  } else {
    req.body.images = savedImages;
  }

  next();
});

// @route  : GET /api/v1/products/
// @desc   : GET All Products
// @access : Public
exports.getAllproducts = factory.getAll(productModel, "Products");

// @route  : GET /api/v1/products/:id
// @desc   : Get Specific Product
// @access : Public
exports.getProduct = factory.getOne(productModel, "reviews");

// @route  : POST /api/v1/products/
// @desc   : Create Product
// @access : Private
exports.createProduct = factory.createOne(productModel);

// @route  : PUT /api/v1/products/:id
// @desc   : Update specific Product
// @access : Private
exports.updateProduct = factory.updateOne(productModel);

// @route  : DELETE /api/v1/products/:id
// @desc   : Delete specific Product
// @access : Private
exports.deleteProduct = factory.deleteOne(productModel);

// @route   : GET /api/v1/products/stats
// @desc    : Get products & inventory KPIs (Admin/Manager)
// @access  : protected/admin-manager
exports.getProductsStats = asyncHandler(async (req, res, next) => {
  const statsResult = await productModel.aggregate([
    {
      $addFields: {
        safeQty: { $max: [0, { $ifNull: ["$quantity", 0] }] },
        basePrice: { $max: [0, { $ifNull: ["$price", 0] }] },
        discountPrice: { $ifNull: ["$priceAfterDiscount", null] },
      },
    },
    {
      $addFields: {
        effectivePrice: {
          $cond: [
            {
              $and: [
                { $ne: ["$discountPrice", null] },
                { $gt: ["$discountPrice", 0] },
                { $lt: ["$discountPrice", "$basePrice"] },
              ],
            },
            "$discountPrice",
            "$basePrice",
          ],
        },
      },
    },
    {
      $group: {
        _id: null,
        totalProducts: { $sum: 1 },
        availableUnits: {
          $sum: {
            $cond: [{ $gt: ["$safeQty", 0] }, "$safeQty", 0],
          },
        },
        lowStockCount: {
          $sum: {
            $cond: [
              {
                $and: [{ $gt: ["$safeQty", 0] }, { $lte: ["$safeQty", 5] }],
              },
              1,
              0,
            ],
          },
        },
        outOfStockCount: {
          $sum: {
            $cond: [{ $eq: ["$safeQty", 0] }, 1, 0],
          },
        },
        inventoryValue: {
          $sum: { $multiply: ["$safeQty", "$effectivePrice"] },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalProducts: 0,
    availableUnits: 0,
    lowStockCount: 0,
    outOfStockCount: 0,
    inventoryValue: 0,
  };

  res.status(200).json({
    status: "Success",
    data: {
      totalProducts: doc.totalProducts,
      availableUnits: doc.availableUnits,
      lowStockCount: doc.lowStockCount,
      outOfStockCount: doc.outOfStockCount,
      inventoryValue: Number(Number(doc.inventoryValue || 0).toFixed(2)),
    },
  });
});
