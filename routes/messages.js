const express = require('express');
const router = express.Router();
const Message = require('../models/Message');

// Update message status
router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const io = req.app.get('io');
    
    const message = await Message.findOneAndUpdate(
      { $or: [{ id }, { meta_msg_id: id }] },
      { status, updated_at: new Date() },
      { new: true }
    );
    
    if (message) {
      io.emit('message_status_update', { id, status });
      res.json(message);
    } else {
      res.status(404).json({ error: 'Message not found' });
    }
  } catch (error) {
    console.error('Error updating message status:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;