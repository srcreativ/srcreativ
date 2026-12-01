package in.srstudio.admin;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Displays Worker-sent FCM inquiry alerts while the app is foregrounded. */
public final class SrStudioFirebaseMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        InquiryPollWorker.showInquiryNotification(this);
    }
}
