# Employee profile-image cleanup

Employee avatars are stored as private, versioned WebP objects in the PROFILE_IMAGES R2 bucket. D1 remains the source of truth for the active avatar key.

## Replacement and deletion

- A new object key is first registered in profile_image_cleanup_queue with a ten-minute safety delay.
- The image is uploaded to R2 before the employee row is changed.
- A D1 batch conditionally switches the employee pointer, removes the new object's rollback-cleanup row, and queues the previous employee-owned key.
- If the R2 upload or D1 pointer transaction fails, the new key remains registered for cleanup; the previous D1 pointer remains unchanged.
- Deleting an avatar clears the D1 pointer and queues the old key in the same D1 batch.
- Bulk avatar updates use the same versioned-key helper and read employees in bounded pages of 50.

## Cleanup worker

The existing five-minute Worker schedule processes at most ten cleanup rows per tick (hard limit 50). It reclaims expired leases, checks that no employee still references the key, deletes the R2 object, and verifies absence with head before removing the queue row. Failures use exponential backoff with jitter and become dead_letter after eight attempts. Logs contain counters and error names only, not employee identifiers, object keys, or image content.

The queue is specific to employee profile images. Leave attachments retain their existing retention cleanup path; report archives retain their existing metadata-on-delete-failure behavior. No production or Staging R2 bucket is created or rebound by this code change.
