const sharp = require("sharp");
// eslint-disable-next-line node/no-missing-require
const { v4: uuidv4 } = require("uuid");

const asyncHandler = require("express-async-handler");
const brandModel = require("../models/brandModel");
const factory = require("./factoryHandler");
const { uploadSingleImg } = require("../middlewares/uploadImageMiddleware");
const productModel = require("../models/productModel");

// upload single image
exports.uploadeBrandImg = uploadSingleImg("image");

// image processing
exports.resizeImageBrand = asyncHandler(async (req, res, next) => {
  const filename = `brand-${uuidv4()}-${Date.now()}.jpeg`;

  if (req.file) {
    await sharp(req.file.buffer)
      .resize(600, 600)
      .toFormat("jpeg")
      .jpeg({ quality: 95 })
      .toFile(`uploads/brands/${filename}`);

    // save img in DB
    req.body.image = filename;
  }

  next();
});

// @route  : GET /api/v1/brands/
// @desc   : GET all brands
// @access : Public
exports.getAllBrands = factory.getAll(brandModel);

// @route  : GET /api/v1/brands/:id
// @desc   : Get Specific brand
// @access : public
exports.getBrand = factory.getOne(brandModel);
// @route  : POST /api/v1/brands/
// @desc   : Create brand
// @access : Private
exports.createBrand = factory.createOne(brandModel);

// @route  : PUT /api/v1/brands/:id
// @desc   : Update specific brand
// @access : Private
exports.updateBrand = factory.updateOne(brandModel);

// @route  : DELETE /api/v1/brands/:id
// @desc   : Delete specific brand
// @access : Private
exports.deleteBrand = factory.deleteOne(brandModel);

// @route   : GET /api/v1/brands/stats
// @desc    : Get brands KPIs (total, used, unused)
// @access  : protected/admin-manager
exports.getBrandsStats = asyncHandler(async (req, res, next) => {
  const statsResult = await brandModel.aggregate([
    {
      $lookup: {
        from: productModel.collection.name,
        localField: "_id",
        foreignField: "brand",
        as: "linkedProducts",
      },
    },
    {
      $addFields: {
        isUsed: { $gt: [{ $size: "$linkedProducts" }, 0] },
      },
    },
    {
      $group: {
        _id: null,
        totalBrands: { $sum: 1 },
        usedBrands: {
          $sum: {
            $cond: ["$isUsed", 1, 0],
          },
        },
        unusedBrands: {
          $sum: {
            $cond: ["$isUsed", 0, 1],
          },
        },
      },
    },
  ]);

  const doc = statsResult[0] || {
    totalBrands: 0,
    usedBrands: 0,
    unusedBrands: 0,
  };

  const totalBrands = doc.totalBrands || 0;
  const usedBrands = doc.usedBrands || 0;
  const unusedBrands = doc.unusedBrands || 0;
  const usageRate =
    totalBrands > 0 ? Number(((usedBrands / totalBrands) * 100).toFixed(1)) : 0;

  res.status(200).json({
    status: "Success",
    data: {
      totalBrands,
      usedBrands,
      unusedBrands,
      usageRate,
    },
  });
});