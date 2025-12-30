import { Hono } from 'hono';
import { Env } from '../index';
import { authMiddleware } from '../middleware/auth';
import { generateId } from '@auction/shared';

const app = new Hono<{ Bindings: Env; Variables: { userId: string } }>();

// All routes require authentication
app.use('*', authMiddleware());

// Upload image for auction
app.post('/upload', async (c) => {
  const userId = c.get('userId');
  
  const formData = await c.req.formData();
  const file = formData.get('file') as File | null;
  const auctionId = formData.get('auctionId') as string | null;

  if (!file) {
    return c.json({ error: 'No file provided' }, 400);
  }

  // Validate file type
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!allowedTypes.includes(file.type)) {
    return c.json({ error: 'Invalid file type. Allowed: JPEG, PNG, WebP, GIF' }, 400);
  }

  // Validate file size (max 5MB)
  const maxSize = 5 * 1024 * 1024; // 5MB
  if (file.size > maxSize) {
    return c.json({ error: 'File too large. Maximum size is 5MB' }, 400);
  }

  // Generate unique key for the image
  const ext = file.name.split('.').pop() || 'jpg';
  const imageId = generateId();
  const key = auctionId 
    ? `auctions/${auctionId}/${imageId}.${ext}`
    : `users/${userId}/${imageId}.${ext}`;

  try {
    // Upload to R2
    await c.env.IMAGES.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type,
      },
      customMetadata: {
        uploadedBy: userId,
        uploadedAt: new Date().toISOString(),
        originalName: file.name,
      },
    });

    // Return the image URL
    // Note: In production, you'd configure a custom domain or use Workers to serve
    const imageUrl = `/api/images/${key}`;

    return c.json({
      success: true,
      imageId,
      key,
      url: imageUrl,
      size: file.size,
      type: file.type,
    });
  } catch (error) {
    console.error('Upload error:', error);
    return c.json({ error: 'Failed to upload image' }, 500);
  }
});

// Delete image
app.delete('/:key{.+}', async (c) => {
  const userId = c.get('userId');
  const key = c.req.param('key');

  try {
    // Get existing object to verify ownership
    const object = await c.env.IMAGES.head(key);
    
    if (!object) {
      return c.json({ error: 'Image not found' }, 404);
    }

    // Check ownership (only owner can delete)
    const uploadedBy = object.customMetadata?.uploadedBy;
    if (uploadedBy !== userId) {
      return c.json({ error: 'Not authorized to delete this image' }, 403);
    }

    await c.env.IMAGES.delete(key);
    return c.json({ success: true, deleted: key });
  } catch (error) {
    console.error('Delete error:', error);
    return c.json({ error: 'Failed to delete image' }, 500);
  }
});

// List images for an auction
app.get('/auction/:auctionId', async (c) => {
  const auctionId = c.req.param('auctionId');

  try {
    const prefix = `auctions/${auctionId}/`;
    const objects = await c.env.IMAGES.list({ prefix });

    const images = objects.objects.map(obj => ({
      key: obj.key,
      url: `/api/images/${obj.key}`,
      size: obj.size,
      uploaded: obj.uploaded,
    }));

    return c.json({ images });
  } catch (error) {
    console.error('List error:', error);
    return c.json({ error: 'Failed to list images' }, 500);
  }
});

export const imageRoutes = app;

// Public route to serve images (separate from authenticated routes)
export const serveImageRoute = new Hono<{ Bindings: Env }>();

serveImageRoute.get('/:key{.+}', async (c) => {
  const key = c.req.param('key');

  try {
    const object = await c.env.IMAGES.get(key);

    if (!object) {
      return c.json({ error: 'Image not found' }, 404);
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('etag', object.httpEtag);
    headers.set('Cache-Control', 'public, max-age=31536000'); // Cache for 1 year

    return new Response(object.body, {
      headers,
    });
  } catch (error) {
    console.error('Serve error:', error);
    return c.json({ error: 'Failed to serve image' }, 500);
  }
});
