const AppError = require('../../lib/AppError');
const service = require('./readings.service');

const parseId = (req) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
    throw new AppError(400, 'Invalid reading id');
  }
  return id;
};

exports.create = async (req, res) => {
  const { reading, alerts } = await service.create(req.userId, req.body);
  res.status(201).json({ reading, alerts });
};

exports.list = async (req, res) => {
  res.json(await service.list(req.userId, req.validated.query));
};

exports.getOne = async (req, res) => {
  res.json({ reading: await service.getOne(req.userId, parseId(req)) });
};

exports.update = async (req, res) => {
  const { reading, alerts } = await service.update(req.userId, parseId(req), req.body);
  res.json({ reading, alerts });
};

exports.remove = async (req, res) => {
  await service.remove(req.userId, parseId(req));
  res.status(204).send();
};
